import { BotManager } from '../ai/BotController';
import type { GameEvent, KillCause } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import { scoreLife } from '../core/Score';
import { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { matchOver, nextMatch, startMatch } from '../systems/MatchSystem';
import { populateArena } from '../systems/SpawnSystem';
import { ByteWriter } from './Bytes';
import {
  Buttons,
  CloseCode,
  deathInfo,
  deathStats,
  encodeText,
  type DeathInfo,
  neutralFlags,
  PROTOCOL_VERSION,
  moveStep,
  SCORES_EVERY,
  writeEaten,
  writeItem,
  writeMove,
  writeNeutral,
  writePlayer,
  writeSnapshotHeader,
  type ClientMessage,
  type PlayerInfo,
  type ServerTextMessage,
} from './Protocol';

/** A connection as the room sees it (a WebSocket on the server, a fake one in tests). */
export interface Connection {
  send(data: string | ArrayBuffer): void;
  close(code: number, reason: string): void;
}

export interface RoomOptions {
  /** One snapshot every this many ticks (2 at 30 Hz = 15 snapshots per second). */
  snapshotEvery: number;
  maxClients: number;
  /**
   * Bots never go below this number, however many humans play. The bot
   * target is max(minBots, cfg.bots.count - humans): with 0, the arena has
   * no bots when cfg.bots.count or more humans play.
   */
  minBots: number;
  /** Seconds without input after which a player stops (a hidden tab, a lost connection). */
  inputTimeout: number;
  /**
   * Called when the life of a human player ends (a death or the end of the
   * match) with its points, for the leaderboards. `key`: the player key the
   * client sent with 'join' ('' = none).
   */
  onPoints: ((key: string, name: string, points: number) => void) | null;
}

const DEFAULT_OPTIONS: RoomOptions = {
  snapshotEvery: 2,
  maxClients: 40,
  minBots: 0,
  inputTimeout: 0.6,
  onPoints: null,
};

/** What a client already has of a neutral object (for the delta). */
interface Known {
  x: number;
  y: number;
  mass: number;
  radius: number;
  ownerId: number;
  flags: number;
  color: number;
  gen: number;
}

export class RoomClient {
  ready = false;
  /**
   * True from the first join: the client plays or looks at its death screen.
   * It counts as a human for the bot target until it disconnects.
   */
  joined = false;
  playerId = -1;
  spectateId = -1;
  aspect = 1.8;
  lastSeq = 0;
  /** World time of the last input. */
  lastInput = 0;
  readonly known = new Map<number, Known>();
  gen = 0;
  /** The player key for the leaderboards ('' = none) and the name of the last join. */
  key = '';
  name = '';
  /** The points of the earlier lives in match `matchId` (systems/MatchSystem). */
  matchPoints = 0;
  matchId = -1;
  /** Message budget: messages in the current second. */
  windowStart = 0;
  windowCount = 0;

  constructor(readonly conn: Connection) {}
}

/** A neutral object that moved less than this (units) since the last send keeps its old position. */
const MOVE_THRESHOLD = 0.2;

/** Room-wide limits for one client's messages per second. */
const MAX_MESSAGES_PER_SECOND = 90;
const MAX_MESSAGE_LENGTH = 512;

/**
 * One multiplayer arena: the authoritative simulation with bots, the human
 * players and their connections. It has no platform code: the Cloudflare
 * Durable Object (server/index.ts) feeds it connections, messages and ticks,
 * and the tests do the same with fake connections.
 */
export class Room {
  readonly world: World;
  readonly bots: BotManager;
  readonly options: RoomOptions;
  private readonly clients = new Set<RoomClient>();
  /** Events since the last snapshot, with their tick. */
  private events: [number, GameEvent][] = [];
  /**
   * Deaths of this tick. The messages go out after the step (then the life
   * stats of the step are complete), before the events.
   */
  private died: { client: RoomClient; victim: Player; killer: Player; cause: KillCause }[] = [];
  private readonly shared = new ByteWriter();
  private readonly out = new ByteWriter(16384);
  private readonly fullW = new ByteWriter(8192);
  private readonly moveW = new ByteWriter(8192);
  private readonly removeW = new ByteWriter(1024);
  private readonly eatenW = new ByteWriter(1024);
  private eatenCount = 0;
  private readonly step: number;
  private readonly neighbors: number[] = [];

  constructor(cfg: GameConfig, options: Partial<RoomOptions> = {}) {
    this.options = { ...DEFAULT_OPTIONS, ...options };
    this.world = new World(cfg);
    this.step = moveStep(cfg.world.width, cfg.world.height);
    this.bots = new BotManager(this.world);
    startMatch(this.world);
    populateArena(this.world);
    this.updateBotTarget();
    this.world.killListeners.push((victim, killer, cause) => this.onKill(victim, killer, cause));
  }

  get clientCount(): number {
    return this.clients.size;
  }

  /**
   * Humans in the arena: the connected clients that joined, alive or on the
   * death screen. A death does not change it, so it does not bring a bot.
   */
  get humanCount(): number {
    let n = 0;
    for (const c of this.clients) if (c.joined) n++;
    return n;
  }

  /** A new connection, or null when the room is full (the connection is closed). */
  connect(conn: Connection): RoomClient | null {
    if (this.clients.size >= this.options.maxClients) {
      conn.close(CloseCode.Full, 'The room is full');
      return null;
    }
    const client = new RoomClient(conn);
    client.lastInput = this.world.time;
    this.clients.add(client);
    return client;
  }

  disconnect(client: RoomClient): void {
    if (!this.clients.delete(client)) return;
    const p = this.world.getPlayer(client.playerId);
    if (p) this.world.removePlayer(p);
    client.playerId = -1;
    this.updateBotTarget();
  }

  /** A text message from a client. Bad or unknown messages are ignored. */
  message(client: RoomClient, data: string): void {
    if (!this.clients.has(client)) return;
    const now = Date.now();
    if (now - client.windowStart >= 1000) {
      client.windowStart = now;
      client.windowCount = 0;
    }
    if (++client.windowCount > MAX_MESSAGES_PER_SECOND) {
      if (client.windowCount > MAX_MESSAGES_PER_SECOND * 3) {
        client.conn.close(CloseCode.Abuse, 'Too many messages');
        this.disconnect(client);
      }
      return;
    }
    if (data.length > MAX_MESSAGE_LENGTH) return;
    let msg: ClientMessage;
    try {
      msg = JSON.parse(data) as ClientMessage;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    switch (msg.t) {
      case 'hello':
        this.hello(client, msg.v, msg.aspect);
        break;
      case 'join':
        if (client.ready) this.join(client, msg.name, msg.key);
        break;
      case 'input':
        this.input(client, msg);
        break;
      case 'view':
        client.aspect = safeAspect(msg.aspect, client.aspect);
        break;
      default:
        break;
    }
  }

  private hello(client: RoomClient, version: unknown, aspect: unknown): void {
    if (version !== PROTOCOL_VERSION) {
      client.conn.close(CloseCode.Version, 'Protocol version mismatch: reload the page');
      this.disconnect(client);
      return;
    }
    client.ready = true;
    client.aspect = safeAspect(aspect, client.aspect);
    const cfg = this.world.config;
    this.sendText(client, {
      t: 'welcome',
      v: PROTOCOL_VERSION,
      tickRate: cfg.simulation.tickRate,
      snapshotEvery: this.options.snapshotEvery,
      levels: cfg.compression.enabled,
      width: cfg.world.width,
      height: cfg.world.height,
    });
    this.sendText(client, { t: 'players', list: this.world.players.map(playerInfo) });
  }

  private join(client: RoomClient, rawName: unknown, rawKey: unknown): void {
    const world = this.world;
    if (world.getPlayer(client.playerId)) return;
    client.name = cleanName(rawName);
    client.key = cleanKey(rawKey);
    if (client.matchId !== world.matchId) {
      client.matchId = world.matchId;
      client.matchPoints = 0;
    }
    const p = world.spawnPlayer(client.name, false);
    p.banked = client.matchPoints;
    client.playerId = p.id;
    client.spectateId = -1;
    client.lastInput = this.world.time;
    p.command.moveX = 0;
    p.command.moveY = 0;
    if (!client.joined) {
      // A new human: one bot leaves now (a dead one first, else the bottom of the ranking).
      client.joined = true;
      this.updateBotTarget();
    }
  }

  private input(client: RoomClient, msg: Extract<ClientMessage, { t: 'input' }>): void {
    const p = this.world.getPlayer(client.playerId);
    if (!p) return;
    const seq = Number(msg.seq);
    if (!Number.isFinite(seq) || seq <= client.lastSeq) return;
    client.lastSeq = seq;
    client.lastInput = this.world.time;
    let mx = Number(msg.mx);
    let my = Number(msg.my);
    if (!Number.isFinite(mx) || !Number.isFinite(my)) mx = my = 0;
    // Never trust the client: clamp the length.
    const len = Math.sqrt(mx * mx + my * my);
    if (len > 1) {
      mx /= len;
      my /= len;
    }
    const b = Number(msg.b) | 0;
    p.command.moveX = mx;
    p.command.moveY = my;
    p.command.boost = (b & Buttons.Boost) !== 0;
    if (b & Buttons.Repulse) p.command.repulse = true;
  }

  /**
   * One bot less for each human (BotManager.setTarget: new bots spawn and
   * extra bots leave at once). Only a join and a disconnect change it.
   */
  private updateBotTarget(): void {
    const cfg = this.world.config;
    this.bots.setTarget(Math.max(this.options.minBots, cfg.bots.count - this.humanCount));
  }

  private onKill(victim: Player, killer: Player, cause: KillCause): void {
    if (victim.isBot) return;
    for (const c of this.clients) {
      if (c.playerId !== victim.id) continue;
      c.playerId = -1;
      c.spectateId = killer.id;
      this.died.push({ client: c, victim, killer, cause });
    }
  }

  /** One simulation tick; every `snapshotEvery` ticks the clients get a snapshot. */
  tick(): void {
    const world = this.world;
    const timeout = this.options.inputTimeout;
    for (const c of this.clients) {
      if (c.playerId < 0 || world.time - c.lastInput < timeout) continue;
      const p = world.getPlayer(c.playerId);
      if (p) {
        p.command.moveX = 0;
        p.command.moveY = 0;
        p.command.boost = false;
      }
    }
    this.bots.update(world.dt);
    world.step();
    const tick = world.tick;
    const fresh = world.drainEvents();
    const spawned: PlayerInfo[] = [];
    for (const e of fresh) {
      this.events.push([tick, e]);
      if (e.type === 'spawn') {
        const p = world.getPlayer(e.playerId);
        if (p) spawned.push(playerInfo(p));
      }
    }
    if (spawned.length > 0) this.broadcastText({ t: 'players', list: spawned });
    // The tick of a death is the tick its step ended on.
    for (const d of this.died) {
      if (!this.clients.has(d.client)) continue;
      const info = deathInfo(world, d.victim, d.killer, d.cause);
      this.bank(d.client, d.victim, info);
      d.client.conn.send(encodeText({ t: 'died', tick, killerId: d.killer.id, info }));
    }
    this.died.length = 0;
    if (matchOver(world)) this.endMatch();
    if (tick % this.options.snapshotEvery === 0) this.sendSnapshots();
    if (tick % Math.max(1, Math.round(SCORES_EVERY / world.dt)) === 0) this.sendScores();
  }

  /** The points of all live players, the king and the end of the match, for the leaderboard, the crown and the clock. */
  private sendScores(): void {
    const world = this.world;
    const list: number[] = [];
    for (const p of world.players) if (p.alive) list.push(p.id, p.score);
    this.broadcastText({ t: 'scores', king: world.kingId, list, match: world.matchId, end: world.matchEndsAt });
  }

  /** The life of the player of `c` ended: its points go to the match points and the leaderboards. */
  private bank(c: RoomClient, victim: Player, info: DeathInfo): void {
    const points = scoreLife(deathStats(info), this.world.config.score).total;
    if (c.matchId === this.world.matchId) c.matchPoints = victim.banked + points;
    if (points > 0 && c.key) this.options.onPoints?.(c.key, c.name, points);
  }

  /** The time is up: the lives of all players end (the humans get their death message), and the next match starts. */
  private endMatch(): void {
    const world = this.world;
    const tick = world.tick;
    for (const c of this.clients) {
      const p = world.getPlayer(c.playerId);
      if (!p) continue;
      const info = deathInfo(world, p, p, 'time');
      this.bank(c, p, info);
      c.conn.send(encodeText({ t: 'died', tick, killerId: p.id, info }));
      c.playerId = -1;
      c.spectateId = -1;
    }
    nextMatch(world);
    this.sendScores();
  }

  private sendSnapshots(): void {
    const world = this.world;
    // Players and items are the same for every client.
    const shared = this.shared;
    shared.reset();
    const players = world.players.length > 255 ? world.players.slice(0, 255) : world.players;
    shared.u8(players.length);
    for (const p of players) writePlayer(shared, p);
    shared.u8(world.stoneItems.length);
    for (const item of world.stoneItems) writeItem(shared, item);

    for (const c of this.clients) {
      if (!c.ready) continue;
      const focus = this.focusOf(c);
      const area = this.interestArea(c, focus);
      this.sendEvents(c, area);
      c.conn.send(this.buildSnapshot(c, focus, area));
    }
    this.events.length = 0;
  }

  /** The player the client sees: its own, the one that killed it, or the heaviest. */
  private focusOf(c: RoomClient): Player | null {
    const world = this.world;
    const own = world.getPlayer(c.playerId);
    if (own) return own;
    const spectated = world.getPlayer(c.spectateId);
    if (spectated) return spectated;
    let best: Player | null = null;
    for (const p of world.players) if (!best || p.mass > best.mass) best = p;
    if (best) c.spectateId = best.id;
    return best;
  }

  /** Center and radius of what the client can see, with a margin for the camera lag. */
  private interestArea(c: RoomClient, focus: Player | null): { x: number; y: number; r: number } {
    const cfg = this.world.config;
    if (!focus) return { x: cfg.world.width / 2, y: cfg.world.height / 2, r: 900 };
    const cam = cfg.camera;
    // Same as Camera.halfHeightForMass, with the zoom-out of spectating.
    const hh = cam.baseHalfHeight * Math.pow(Math.max(focus.mass, 1) / cfg.mass.initial, cam.massExponent) * 1.25;
    const hw = hh * c.aspect;
    return { x: focus.x, y: focus.y, r: Math.sqrt(hw * hw + hh * hh) * 1.1 + 150 };
  }

  /**
   * The events near the client as JSON. Absorbed neutral objects that the
   * client has go into the snapshot instead (eatenW), as 9 bytes each.
   */
  private sendEvents(c: RoomClient, area: { x: number; y: number; r: number }): void {
    this.eatenW.reset();
    this.eatenCount = 0;
    if (this.events.length === 0) return;
    const r = area.r * Math.sqrt(1.5);
    const list: [number, GameEvent][] = [];
    const tick = this.world.tick;
    for (const item of this.events) {
      const e = item[1];
      if (e.type === 'absorb' && e.preyKind === Kind.Neutral) {
        if (c.known.has(e.preyId) && this.eatenCount < 0xffff) {
          writeEaten(this.eatenW, e.preyId, e.absorberId, tick - item[0]);
          this.eatenCount++;
        }
        continue;
      }
      if ('x' in e) {
        // A fireball counts when its blast can reach the view.
        const reach = r + ('reach' in e ? e.reach : 0);
        const dx = e.x - area.x;
        const dy = e.y - area.y;
        if (dx * dx + dy * dy > reach * reach) continue;
      }
      list.push(item);
    }
    if (list.length > 0) this.sendText(c, { t: 'events', list });
  }

  private buildSnapshot(c: RoomClient, focus: Player | null, area: { x: number; y: number; r: number }): ArrayBuffer {
    const world = this.world;
    const gen = ++c.gen;
    const fullW = this.fullW;
    const moveW = this.moveW;
    const removeW = this.removeW;
    fullW.reset();
    moveW.reset();
    removeW.reset();
    let fulls = 0;
    let moves = 0;
    let removes = 0;

    const n = world.hash.query(area.x, area.y, area.r, this.neighbors);
    for (let k = 0; k < n; k++) {
      const e = world.entities[this.neighbors[k]];
      if (!e || !e.alive || e.kind !== Kind.Neutral) continue;
      const dx = e.x - area.x;
      const dy = e.y - area.y;
      const reach = area.r + e.radius;
      if (dx * dx + dy * dy > reach * reach) continue;
      const nt = e as Neutral;
      const flags = neutralFlags(nt);
      const known = c.known.get(e.id);
      if (
        !known ||
        known.mass !== e.mass ||
        known.radius !== e.radius ||
        known.ownerId !== e.ownerId ||
        known.flags !== flags ||
        known.color !== e.color
      ) {
        if (fulls >= 0xffff) continue;
        writeNeutral(fullW, nt);
        fulls++;
        if (known) {
          known.x = e.x;
          known.y = e.y;
          known.mass = e.mass;
          known.radius = e.radius;
          known.ownerId = e.ownerId;
          known.flags = flags;
          known.color = e.color;
          known.gen = gen;
        } else {
          c.known.set(e.id, { x: e.x, y: e.y, mass: e.mass, radius: e.radius, ownerId: e.ownerId, flags, color: e.color, gen });
        }
        continue;
      }
      known.gen = gen;
      if (Math.abs(known.x - e.x) > MOVE_THRESHOLD || Math.abs(known.y - e.y) > MOVE_THRESHOLD) {
        if (moves >= 0xffff) continue;
        writeMove(moveW, nt, this.step);
        moves++;
        known.x = e.x;
        known.y = e.y;
      }
    }
    // Everything the client has that is gone or out of the area.
    for (const [id, known] of c.known) {
      if (known.gen === gen) continue;
      c.known.delete(id);
      if (removes >= 0xffff) continue;
      removeW.u32(id);
      removes++;
    }

    const own = world.getPlayer(c.playerId);
    const out = this.out;
    out.reset();
    writeSnapshotHeader(out, world.tick, own ? own.id : -1, focus ? focus.id : -1, c.lastSeq, own ? own.repulseCooldown : 0);
    out.append(this.shared);
    out.u16(fulls);
    out.append(fullW);
    out.u16(moves);
    out.append(moveW);
    out.u16(removes);
    out.append(removeW);
    out.u16(this.eatenCount);
    out.append(this.eatenW);
    return out.toArrayBuffer();
  }

  private sendText(c: RoomClient, msg: ServerTextMessage): void {
    c.conn.send(encodeText(msg));
  }

  private broadcastText(msg: ServerTextMessage): void {
    const text = encodeText(msg);
    for (const c of this.clients) if (c.ready) c.conn.send(text);
  }
}

function playerInfo(p: Player): PlayerInfo {
  return { id: p.id, name: p.name, skin: p.skin, bot: p.isBot };
}

/** A printable name of 1-16 characters. */
/** A player key from the client: 8 to 64 letters, digits and dashes, else '' (none). */
export function cleanKey(raw: unknown): string {
  return typeof raw === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(raw) ? raw : '';
}

export function cleanName(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  // Control characters and the like go; letters of all languages and emoji stay.
  const clean = [...text.replace(/[\p{C}\p{Z}]+/gu, ' ').trim()].slice(0, 16).join('').trim();
  return clean || 'Player';
}

function safeAspect(raw: unknown, fallback: number): number {
  const v = Number(raw);
  return Number.isFinite(v) ? Math.min(2.6, Math.max(0.4, v)) : fallback;
}
