import type { GameEvent } from '../core/Events';
import { SLIME_COLORS, type GameConfig } from '../core/GameConfig';
import { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import { FRAGMENT_TYPE, Neutral } from '../entities/Particle';
import { Player } from '../entities/Player';
import { gravityLevel, gravityMultiplier, gravityRange, playerMaxSpeed } from '../physics/MassModel';
import { refreshPlayerDerived } from '../systems/CompressionSystem';
import { PlayerFlags, NeutralFlags, type DeathInfo, type PlayerInfo, type Snapshot } from './Protocol';

/** A mirrored body: the positions of the last two applied snapshots. */
interface Track {
  e: Entity;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  /** In the world's entity list yet (new droplets wait for their tick). */
  inserted: boolean;
  addAt: number;
  /** Tick at which it leaves, -1 = it stays. */
  removeAt: number;
}

interface Pending {
  tick: number;
  event?: GameEvent;
  died?: { killerId: number; info: DeathInfo };
}

/** Snapshots that wait longer than this are applied at once (a hidden tab). */
const MAX_QUEUE = 45;
const MAX_PENDING = 2000;

/**
 * The client's copy of the server arena. Snapshots are applied in order and
 * the bodies are interpolated between the last two, drawn a little in the
 * past (`delayTicks`) so a late packet does not stop the motion. Events, new
 * droplets and removals wait for their tick, so an absorption shows when the
 * bodies meet on screen. The renderer and the HUD read `world` like an
 * offline world.
 */
export class RemoteWorld {
  readonly world: World;
  private readonly tickRate: number;
  private readonly delayTicks: number;
  private readonly tracks = new Map<number, Track>();
  private readonly info = new Map<number, PlayerInfo>();
  /** The last points from the server, by player id (a new player gets them when it appears). */
  private readonly scores = new Map<number, number>();
  private readonly queue: Snapshot[] = [];
  private pending: Pending[] = [];
  private pendingHead = 0;
  private readonly waiting: Track[] = [];

  /** Render clock in ticks (fractional). */
  renderTick = -1;
  private latestTick = -1;
  private fromTick = 0;
  private toTick = -Infinity;

  /** From the last applied snapshot. */
  localId = -1;
  focusId = -1;
  ackSeq = 0;

  onDied: ((killerId: number, info: DeathInfo) => void) | null = null;

  constructor(cfg: GameConfig, tickRate: number, snapshotEvery: number) {
    this.world = new World(cfg);
    this.tickRate = tickRate;
    this.delayTicks = snapshotEvery * 2;
  }

  /** How far (ms) the drawn state is behind the newest snapshot (debug line). */
  get bufferMs(): number {
    return this.latestTick < 0 ? 0 : ((this.latestTick - this.renderTick) / this.tickRate) * 1000;
  }

  addPlayers(list: readonly PlayerInfo[]): void {
    for (const p of list) {
      this.info.set(p.id, p);
      const track = this.tracks.get(p.id);
      if (track && track.e.kind === Kind.Player) applyInfo(track.e as Player, p);
    }
  }

  /** The points of the players and the king ('scores' message). The values from the network are checked. */
  setScores(king: unknown, list: unknown, match?: unknown, end?: unknown): void {
    if (!Array.isArray(list)) return;
    if (typeof match === 'number' && Number.isInteger(match)) this.world.matchId = match;
    if (typeof end === 'number' && Number.isFinite(end)) this.world.matchEndsAt = end;
    this.scores.clear();
    for (let i = 0; i + 1 < list.length; i += 2) {
      const id: unknown = list[i];
      const points: unknown = list[i + 1];
      if (typeof id !== 'number' || typeof points !== 'number' || !Number.isFinite(points)) continue;
      this.scores.set(id, Math.max(0, Math.round(points)));
    }
    for (const t of this.tracks.values()) {
      if (t.e.kind === Kind.Player) (t.e as Player).score = this.scores.get(t.e.id) ?? 0;
    }
    this.world.kingId = typeof king === 'number' && Number.isInteger(king) ? king : -1;
  }

  addEvents(list: readonly [number, GameEvent][]): void {
    for (const [tick, event] of list) this.queuePending({ tick, event });
    this.trimPending();
  }

  addDeath(tick: number, killerId: number, info: DeathInfo): void {
    this.queuePending({ tick, died: { killerId, info } });
  }

  /** Keeps the pending list in tick order (they arrive almost in order). */
  private queuePending(item: Pending): void {
    const list = this.pending;
    let i = list.length;
    while (i > this.pendingHead && list[i - 1].tick > item.tick) i--;
    if (i === list.length) list.push(item);
    else list.splice(i, 0, item);
  }

  addSnapshot(s: Snapshot): void {
    this.queue.push(s);
    this.latestTick = Math.max(this.latestTick, s.tick);
    // Nobody draws (a hidden tab): keep the copy current without a backlog.
    while (this.queue.length > MAX_QUEUE) {
      const old = this.queue.shift();
      if (old) this.apply(old);
    }
  }

  /** Advances the render clock and brings the world to it. */
  update(frameDt: number): void {
    if (this.latestTick < 0) return;
    const target = this.latestTick - this.delayTicks;
    if (this.renderTick < 0 || Math.abs(target - this.renderTick) > this.tickRate) {
      this.renderTick = target;
    } else {
      // Run a little faster or slower to stay `delayTicks` behind the newest snapshot.
      const rate = 1 + Math.max(-0.25, Math.min(0.25, (target - this.renderTick) * 0.08));
      this.renderTick += frameDt * this.tickRate * rate;
    }
    while (this.queue.length > 0 && this.renderTick >= this.toTick) {
      const s = this.queue.shift();
      if (s) this.apply(s);
    }
    this.firePending();
    this.settle();
  }

  private apply(s: Snapshot): void {
    const world = this.world;
    const cfg = world.config;
    const first = this.toTick === -Infinity;
    this.fromTick = first ? s.tick : this.toTick;
    this.toTick = s.tick;
    const span = Math.max(1, this.toTick - this.fromTick) / this.tickRate;

    for (const t of this.tracks.values()) {
      t.fromX = t.toX;
      t.fromY = t.toY;
    }

    // Players: the list is complete; a player that is missing has left.
    const seen = new Set<number>();
    for (const ps of s.players) {
      seen.add(ps.id);
      let t = this.tracks.get(ps.id);
      if (!t) {
        const info = this.info.get(ps.id);
        const p = new Player(ps.id, '…', info?.bot ?? false, ps.mass, world.time);
        if (info) applyInfo(p, info);
        p.score = this.scores.get(ps.id) ?? 0;
        p.setPosition(ps.x, ps.y);
        t = { e: p, fromX: ps.x, fromY: ps.y, toX: ps.x, toY: ps.y, inserted: true, addAt: 0, removeAt: -1 };
        this.tracks.set(ps.id, t);
        world.insert(p);
      }
      const p = t.e as Player;
      t.toX = ps.x;
      t.toY = ps.y;
      p.vx = ps.vx;
      p.vy = ps.vy;
      p.gx = ps.gx;
      p.gy = ps.gy;
      p.mass = ps.mass;
      p.compressionLevel = ps.level;
      p.boosting = (ps.flags & PlayerFlags.Boosting) !== 0;
      p.blazing = (ps.flags & PlayerFlags.Blazing) !== 0;
      p.hitProtection = (ps.flags & PlayerFlags.HitProtected) !== 0 ? 1 : 0;
      p.heat = ps.heat;
      p.regroupTimer = ps.regroupTimer;
      p.stoneTimer = ps.stoneTimer;
      p.burnTimer = ps.burnTimer;
      p.spawnProtection = ps.spawnProtection;
      p.repulseProtection = ps.repulseProtection;
      if (ps.facingX !== 0 || ps.facingY !== 0) {
        p.facingX = ps.facingX;
        p.facingY = ps.facingY;
      }
      refreshPlayerDerived(world, p);
      p.maxSpeed = playerMaxSpeed(p.mass, cfg) * (p.stoneTimer > 0 ? cfg.stone.speedMultiplier : 1);
      p.gravityRange = gravityRange(p.mass, p.compressionLevel, cfg);
      p.gravityMultiplier = gravityMultiplier(gravityLevel(p.mass, p.compressionLevel, cfg), cfg);
    }
    for (const t of this.tracks.values()) {
      if (t.e.kind === Kind.Player && t.removeAt < 0 && !seen.has(t.e.id)) t.removeAt = s.tick;
    }

    // Neutral objects: new or changed ones, moves and removals.
    for (const ns of s.neutrals) {
      let t = this.tracks.get(ns.id);
      if (!t) {
        const n = new Neutral(ns.id, ns.mass, ns.color, ns.typeIndex, phaseOf(ns.id));
        n.setPosition(ns.x, ns.y);
        // Loose droplets and pieces appear on their tick, next to the body that threw them.
        const dynamic = ns.typeIndex < 0 && !first;
        t = { e: n, fromX: ns.x, fromY: ns.y, toX: ns.x, toY: ns.y, inserted: !dynamic, addAt: s.tick, removeAt: -1 };
        this.tracks.set(ns.id, t);
        if (dynamic) this.waiting.push(t);
        else world.insert(n);
      }
      const e = t.e;
      t.toX = ns.x;
      t.toY = ns.y;
      t.removeAt = -1;
      e.mass = ns.mass;
      e.radius = ns.radius;
      e.color = ns.color;
      e.ownerId = ns.ownerId;
      e.ownerImmune = (ns.flags & NeutralFlags.OwnerImmune) !== 0 ? 1 : 0;
    }
    const moves = s.moves;
    for (let i = 0; i < moves.length; i += 3) {
      const t = this.tracks.get(moves[i]);
      if (!t) continue;
      t.toX = moves[i + 1];
      t.toY = moves[i + 2];
    }
    for (const id of s.removed) {
      const t = this.tracks.get(id);
      if (t && t.removeAt < 0) t.removeAt = s.tick;
    }
    // Absorbed objects: the absorb event comes from the copy of the object.
    const eaten = s.eaten;
    for (let i = 0; i < eaten.length; i += 3) {
      const t = this.tracks.get(eaten[i]);
      if (!t) continue;
      const e = t.e;
      this.queuePending({
        tick: eaten[i + 2],
        event: {
          type: 'absorb',
          absorberId: eaten[i + 1],
          preyId: e.id,
          preyKind: Kind.Neutral,
          mass: e.mass,
          x: t.toX,
          y: t.toY,
          preyRadius: e.radius,
          preyColor: e.color,
        },
      });
    }
    // Neutral velocity from the motion between the two snapshots (droplets stretch along it).
    for (const t of this.tracks.values()) {
      if (t.e.kind === Kind.Player) continue;
      t.e.vx = (t.toX - t.fromX) / span;
      t.e.vy = (t.toY - t.fromY) / span;
    }

    const items = world.stoneItems;
    items.length = s.items.length;
    for (let i = 0; i < s.items.length; i++) {
      const src = s.items[i];
      const item = items[i] ?? { x: 0, y: 0, active: false, respawnIn: 0, serial: 0 };
      item.x = src.x;
      item.y = src.y;
      item.active = src.active;
      item.serial = src.serial;
      items[i] = item;
    }

    this.localId = s.you;
    this.focusId = s.focus;
    this.ackSeq = s.ackSeq;
    const local = world.getPlayer(s.you);
    if (local) local.repulseCooldown = s.repulseCooldown;
    world.flush();
  }

  /** Events and deaths whose tick the render clock has reached. */
  private firePending(): void {
    const list = this.pending;
    while (this.pendingHead < list.length && list[this.pendingHead].tick <= this.renderTick) {
      const item = list[this.pendingHead++];
      if (item.event) this.world.events.push(item.event);
      if (item.died) this.onDied?.(item.died.killerId, item.died.info);
    }
    if (this.pendingHead > 256) {
      list.splice(0, this.pendingHead);
      this.pendingHead = 0;
    }
  }

  private trimPending(): void {
    const extra = this.pending.length - this.pendingHead - MAX_PENDING;
    if (extra > 0) this.pendingHead += extra;
  }

  /** Inserts waiting bodies, removes leaving ones and interpolates all positions. */
  private settle(): void {
    const world = this.world;
    const r = this.renderTick;
    let changed = false;
    if (this.waiting.length > 0) {
      let kept = 0;
      for (const t of this.waiting) {
        if (t.removeAt >= 0 && t.removeAt <= r) {
          this.tracks.delete(t.e.id);
          continue;
        }
        if (t.addAt <= r) {
          t.inserted = true;
          world.insert(t.e);
          changed = true;
        } else {
          this.waiting[kept++] = t;
        }
      }
      this.waiting.length = kept;
    }
    const span = this.toTick - this.fromTick;
    const k = span > 0 ? Math.max(0, Math.min(1, (r - this.fromTick) / span)) : 1;
    for (const t of this.tracks.values()) {
      if (t.removeAt >= 0 && t.removeAt <= r) {
        this.tracks.delete(t.e.id);
        if (t.inserted) {
          world.discard(t.e);
          changed = true;
        }
        continue;
      }
      const x = t.fromX + (t.toX - t.fromX) * k;
      const y = t.fromY + (t.toY - t.fromY) * k;
      t.e.x = x;
      t.e.y = y;
      t.e.prevX = x;
      t.e.prevY = y;
    }
    if (changed) world.flush();
    // Shatter pieces with an owner: the renderer draws strands and eyes for them.
    const fragments = world.fragments;
    fragments.length = 0;
    for (const e of world.entities) {
      if (e.kind === Kind.Neutral && (e as Neutral).typeIndex === FRAGMENT_TYPE && e.ownerId >= 0) fragments.push(e as Neutral);
    }
    world.ownedFragments = fragments.length;
    world.hash.build(world.entities);
    world.time = Math.max(0, r) / this.tickRate;
  }
}

function applyInfo(p: Player, info: PlayerInfo): void {
  p.name = info.name;
  p.skin = info.skin;
  p.color = SLIME_COLORS[info.skin % SLIME_COLORS.length];
}

/** A stable wobble phase from the id (the server does not send it). */
function phaseOf(id: number): number {
  return ((Math.imul(id, 2654435761) >>> 0) / 4294967296) * Math.PI * 2;
}
