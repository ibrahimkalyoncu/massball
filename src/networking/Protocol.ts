import type { GameEvent, KillCause } from '../core/Events';
import { LIFE_STAT_KEYS, lifeStats, type LifeStats } from '../core/Score';
import type { World } from '../core/World';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import type { StoneItem } from '../systems/StoneSystem';
import { ByteReader, type ByteWriter } from './Bytes';

/**
 * Messages between the browser and the multiplayer server (server/index.ts,
 * networking/Room). The server runs the simulation; a client sends its input
 * and draws the snapshots it receives.
 *
 * Control messages and events are JSON text. Snapshots are binary (about
 * 34 bytes per player, 28 bytes per new neutral object and 8 per move),
 * because they go out 15 times per second to every client.
 *
 * A new event type, or a new field of an event, needs no new
 * PROTOCOL_VERSION: clients skip the event types they do not know. Change
 * the version when a field goes or changes its meaning, or when the
 * snapshot changes.
 */
export const PROTOCOL_VERSION = 2;

/** WebSocket path of the one public room. */
export const ROOM_PATH = '/room/main';
/** GET: `{ players }`, the number of humans in the room. */
export const STATUS_PATH = '/status';

/** Close codes of the server (4000-4999 are free for applications). */
export const CloseCode = {
  Full: 4001,
  Version: 4002,
  Abuse: 4003,
} as const;

/** Button bit flags in an input message. */
export const Buttons = {
  Boost: 1,
  Repulse: 2,
} as const;

/** What the death screen shows. */
export interface DeathInfo {
  killerName: string;
  /** How the player died: the death screen says "Absorbed by" or "Crashed by". */
  cause: KillCause;
  killerColor: number;
  maxMass: number;
  maxLevel: number;
  /** False with compression levels off: the screen shows no level. */
  levels: boolean;
  /** Players absorbed or crashed. */
  kills: number;
  timeAlive: number;
  /**
   * The stats of the life, for the score (core/Score). The client computes
   * the score itself with the same function and config. A server from before
   * the score does not send them: see deathStats().
   */
  stats?: LifeStats;
}

/**
 * The death info of `victim`, which `killer` killed in the last
 * world.step(). Call it after the step: then the life stats of the step are
 * complete (StatsSystem runs at its end).
 */
export function deathInfo(world: World, victim: Player, killer: Player, cause: KillCause): DeathInfo {
  // Kills happen inside the step, at the time the step started.
  const stats = lifeStats(victim, world.time - world.dt);
  return {
    killerName: killer.name,
    cause,
    killerColor: killer.color,
    maxMass: victim.stats.maxMass,
    maxLevel: victim.stats.maxLevel,
    levels: world.config.compression.enabled,
    kills: stats.kills,
    timeAlive: stats.timeAlive,
    stats,
  };
}

/**
 * The life stats of a death message. The values from the network are
 * checked (a bad value counts as 0). Without `stats` (a server from before
 * the score), the stats come from the older fields, without rank, king time,
 * bites, burns and crashes.
 */
export function deathStats(info: DeathInfo): LifeStats {
  const raw: unknown = info.stats;
  const out: LifeStats = { peakMass: 0, timeAlive: 0, bestRank: 0, kingTime: 0, kills: 0, bites: 0, burns: 0, crashes: 0, ringKills: 0, ringHits: 0, traps: 0, ringDamage: 0 };
  if (raw && typeof raw === 'object') {
    const fields = raw as Partial<Record<keyof LifeStats, unknown>>;
    for (const key of LIFE_STAT_KEYS) out[key] = cleanNumber(fields[key]);
    return out;
  }
  out.peakMass = Math.round(cleanNumber(info.maxMass));
  out.timeAlive = cleanNumber(info.timeAlive);
  out.kills = cleanNumber(info.kills);
  return out;
}

function cleanNumber(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/** The parts of a player that never change. */
export interface PlayerInfo {
  id: number;
  name: string;
  /** Index into SLIME_COLORS. */
  skin: number;
  bot: boolean;
}

export type ClientMessage =
  /** First message. `aspect`: view width / height, for the interest area. */
  | { t: 'hello'; v: number; aspect: number }
  /** Spawn a player (also "play again" after a death). `key`: the player key for the leaderboards. */
  | { t: 'join'; name: string; key?: string }
  /** `seq` increases with each input. Move direction (length <= 1) and Buttons flags. */
  | { t: 'input'; seq: number; mx: number; my: number; b: number }
  | { t: 'view'; aspect: number };

export interface WelcomeMessage {
  t: 'welcome';
  v: number;
  tickRate: number;
  /** One snapshot every this many ticks. */
  snapshotEvery: number;
  /** compression.enabled of the room. */
  levels: boolean;
  /** Arena size: moves are positions in steps of size / 65535. */
  width: number;
  height: number;
}

/** Units per step of a u16 position in a move record. */
export function moveStep(width: number, height: number): number {
  return Math.max(width, height) / 0xffff;
}

export type ServerTextMessage =
  | WelcomeMessage
  | { t: 'players'; list: PlayerInfo[] }
  /** Events near the client, each with its tick. */
  | { t: 'events'; list: [number, GameEvent][] }
  | { t: 'died'; tick: number; killerId: number; info: DeathInfo }
  /**
   * The match points of the live players (id, points pairs), the king (-1:
   * none), the match number and its end (world time, s), every SCORES_EVERY s.
   */
  | { t: 'scores'; king: number; list: number[]; match?: number; end?: number };

/** Seconds between two 'scores' messages. */
export const SCORES_EVERY = 0.5;

// ------------------------------------------------------------------ snapshots

/** First byte of a binary message. */
export const SNAPSHOT_TYPE = 1;

/** Player flag bits in a snapshot. */
export const PlayerFlags = {
  Boosting: 1,
  Blazing: 2,
  HitProtected: 4,
} as const;

/** Neutral flag bits in a snapshot. */
export const NeutralFlags = {
  /** The owner does not attract or absorb it yet (it is drawn a little transparent). */
  OwnerImmune: 1,
} as const;

export interface PlayerSnapshot {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gx: number;
  gy: number;
  mass: number;
  level: number;
  flags: number;
  heat: number;
  regroupTimer: number;
  stoneTimer: number;
  burnTimer: number;
  spawnProtection: number;
  repulseProtection: number;
  facingX: number;
  facingY: number;
}

export interface NeutralSnapshot {
  id: number;
  x: number;
  y: number;
  mass: number;
  radius: number;
  typeIndex: number;
  flags: number;
  color: number;
  /** -1: no owner. */
  ownerId: number;
}

export interface ItemSnapshot {
  x: number;
  y: number;
  active: boolean;
  serial: number;
}

/**
 * One snapshot for one client. Players and stone items are complete. Neutral
 * objects are a delta against what this client already has: `neutrals` are
 * new or changed, `moves` only changed position, `removed` died or left the
 * interest area. `eaten` are the absorptions of objects the client has (the
 * client builds the absorb events from its own copy: far less data than JSON).
 */
export interface Snapshot {
  tick: number;
  /** The client's own player, -1 if none. */
  you: number;
  /** The player the interest area follows (you, or the one you spectate). */
  focus: number;
  /** The last input sequence the server applied. */
  ackSeq: number;
  repulseCooldown: number;
  players: PlayerSnapshot[];
  items: ItemSnapshot[];
  neutrals: NeutralSnapshot[];
  /** id, x, y triples. */
  moves: number[];
  removed: number[];
  /** preyId, absorberId (-1: none), tick triples. */
  eaten: number[];
}

/** Seconds as u8 in steps of 1/20 s (up to 12.75 s). */
const TIMER_SCALE = 20;

export function writeSnapshotHeader(w: ByteWriter, tick: number, you: number, focus: number, ackSeq: number, repulseCooldown: number): void {
  w.u8(SNAPSHOT_TYPE);
  w.u32(tick);
  w.u32(you < 0 ? 0 : you);
  w.u32(focus < 0 ? 0 : focus);
  w.u32(ackSeq);
  w.u16(repulseCooldown * 100);
}

export function writePlayer(w: ByteWriter, p: Player): void {
  w.u32(p.id);
  w.f32(p.x);
  w.f32(p.y);
  w.i16(p.vx);
  w.i16(p.vy);
  w.i16(p.gx);
  w.i16(p.gy);
  w.f32(p.mass);
  w.u8(p.compressionLevel);
  w.u8((p.boosting ? PlayerFlags.Boosting : 0) | (p.blazing ? PlayerFlags.Blazing : 0) | (p.hitProtection > 0 ? PlayerFlags.HitProtected : 0));
  w.u8(p.heat * 255);
  w.u8(p.regroupTimer * TIMER_SCALE);
  w.u8(p.stoneTimer * TIMER_SCALE);
  w.u8(p.burnTimer * TIMER_SCALE);
  w.u8(p.spawnProtection * TIMER_SCALE);
  w.u8(p.repulseProtection * TIMER_SCALE);
  w.i8(p.facingX * 127);
  w.i8(p.facingY * 127);
}

export function writeItem(w: ByteWriter, item: StoneItem): void {
  w.f32(item.x);
  w.f32(item.y);
  w.u8(item.active ? 1 : 0);
  w.u16(item.serial & 0xffff);
}

export function neutralFlags(n: Neutral): number {
  return n.ownerImmune > 0 ? NeutralFlags.OwnerImmune : 0;
}

export function writeNeutral(w: ByteWriter, n: Neutral): void {
  w.u32(n.id);
  w.f32(n.x);
  w.f32(n.y);
  w.f32(n.mass);
  w.u16(n.radius * 16);
  w.i8(n.typeIndex);
  w.u8(neutralFlags(n));
  w.u32(n.color);
  w.u32(n.ownerId < 0 ? 0 : n.ownerId);
}

/** A changed position: 8 bytes. `step` from moveStep(). */
export function writeMove(w: ByteWriter, n: Neutral, step: number): void {
  w.u32(n.id);
  w.u16(n.x / step);
  w.u16(n.y / step);
}

export function writeEaten(w: ByteWriter, preyId: number, absorberId: number, ticksAgo: number): void {
  w.u32(preyId);
  w.u32(absorberId < 0 ? 0 : absorberId);
  w.u8(ticksAgo);
}

/** Reads a binary snapshot. Throws on a malformed message. */
export function decodeSnapshot(buf: ArrayBuffer, step: number): Snapshot {
  const r = new ByteReader(buf);
  if (r.u8() !== SNAPSHOT_TYPE) throw new Error('Not a snapshot');
  const tick = r.u32();
  const you = r.u32() || -1;
  const focus = r.u32() || -1;
  const ackSeq = r.u32();
  const repulseCooldown = r.u16() / 100;

  const players: PlayerSnapshot[] = [];
  for (let i = r.u8(); i > 0; i--) {
    players.push({
      id: r.u32(),
      x: r.f32(),
      y: r.f32(),
      vx: r.i16(),
      vy: r.i16(),
      gx: r.i16(),
      gy: r.i16(),
      mass: r.f32(),
      level: r.u8(),
      flags: r.u8(),
      heat: r.u8() / 255,
      regroupTimer: r.u8() / TIMER_SCALE,
      stoneTimer: r.u8() / TIMER_SCALE,
      burnTimer: r.u8() / TIMER_SCALE,
      spawnProtection: r.u8() / TIMER_SCALE,
      repulseProtection: r.u8() / TIMER_SCALE,
      facingX: r.i8() / 127,
      facingY: r.i8() / 127,
    });
  }

  const items: ItemSnapshot[] = [];
  for (let i = r.u8(); i > 0; i--) {
    items.push({ x: r.f32(), y: r.f32(), active: r.u8() !== 0, serial: r.u16() });
  }

  const neutrals: NeutralSnapshot[] = [];
  for (let i = r.u16(); i > 0; i--) {
    neutrals.push({
      id: r.u32(),
      x: r.f32(),
      y: r.f32(),
      mass: r.f32(),
      radius: r.u16() / 16,
      typeIndex: r.i8(),
      flags: r.u8(),
      color: r.u32(),
      ownerId: r.u32() || -1,
    });
  }

  const moveCount = r.u16();
  const moves = new Array<number>(moveCount * 3);
  for (let i = 0; i < moveCount * 3; i += 3) {
    moves[i] = r.u32();
    moves[i + 1] = r.u16() * step;
    moves[i + 2] = r.u16() * step;
  }

  const removed: number[] = [];
  for (let i = r.u16(); i > 0; i--) removed.push(r.u32());

  const eaten: number[] = [];
  for (let i = r.u16(); i > 0; i--) eaten.push(r.u32(), r.u32() || -1, tick - r.u8());

  return { tick, you, focus, ackSeq, repulseCooldown, players, items, neutrals, moves, removed, eaten };
}

/** JSON for the events: fractions rounded to 2 decimals keep the text short. */
export function encodeText(msg: ServerTextMessage | ClientMessage): string {
  return JSON.stringify(msg, (_key, value: unknown) =>
    typeof value === 'number' && !Number.isInteger(value) ? Math.round(value * 100) / 100 : value,
  );
}
