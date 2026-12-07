import type { GameEvent } from '../core/Events';
import type { World } from '../core/World';
import type { PlayerCommand } from '../input/PlayerCommand';

/**
 * Message shapes for a future authoritative multiplayer server (planned in
 * .NET with WebSockets). The server runs the same fixed-tick simulation; a
 * client only sends its inputs and draws the snapshots it receives.
 *
 * JSON keeps the first version easy to debug. A binary encoding (for example
 * MessagePack or a custom layout) can replace it without changing the shapes.
 */
export const PROTOCOL_VERSION = 4;

/** Button bit flags in an input message. */
export const Buttons = {
  Boost: 1,
  Repulse: 2,
} as const;

export type ClientMessage =
  | { t: 'join'; v: number; name: string }
  /** `seq` increases with each input; the server acknowledges it in snapshots. */
  | { t: 'input'; seq: number; mx: number; my: number; buttons: number }
  | { t: 'ping'; time: number };

export interface PlayerState {
  id: number;
  name: string;
  /** Body color: an index into SLIME_COLORS. */
  skin: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  mass: number;
  level: number;
  /**
   * Bit 0 boosting, bit 1 regrouping after a shatter, bit 2 absorb-protected,
   * bit 3 stone mode, bit 4 blazing, bit 5 burning.
   */
  flags: number;
  /** Fire mode heat, 0..1 (two decimals). */
  heat: number;
}

/** A stone item that can be taken (StoneSystem). */
export interface StoneItemState {
  slot: number;
  x: number;
  y: number;
}

export interface NeutralState {
  id: number;
  x: number;
  y: number;
  mass: number;
}

export type ServerMessage =
  | { t: 'welcome'; v: number; playerId: number; tickRate: number; width: number; height: number }
  | {
      t: 'snapshot';
      tick: number;
      ackSeq: number;
      players: PlayerState[];
      /** Neutral objects near the receiving player (interest management). */
      neutrals: NeutralState[];
      removed: number[];
      /** Stone items that can be taken now. */
      items: StoneItemState[];
    }
  | { t: 'events'; tick: number; events: GameEvent[] }
  | { t: 'pong'; time: number };

export function encodeInput(cmd: PlayerCommand, seq: number): ClientMessage {
  let buttons = 0;
  if (cmd.boost) buttons |= Buttons.Boost;
  if (cmd.repulse) buttons |= Buttons.Repulse;
  // Two decimals are enough for a direction and keep messages small.
  return { t: 'input', seq, mx: Math.round(cmd.moveX * 100) / 100, my: Math.round(cmd.moveY * 100) / 100, buttons };
}

/** Server side: applies an input message to a player's command. */
export function applyInput(msg: Extract<ClientMessage, { t: 'input' }>, cmd: PlayerCommand): void {
  const len = Math.sqrt(msg.mx * msg.mx + msg.my * msg.my);
  const s = len > 1 ? 1 / len : 1; // never trust the client: clamp the length
  cmd.moveX = msg.mx * s;
  cmd.moveY = msg.my * s;
  cmd.boost = (msg.buttons & Buttons.Boost) !== 0;
  if (msg.buttons & Buttons.Repulse) cmd.repulse = true;
}

/** Server side: the player part of a snapshot. */
export function snapshotPlayers(world: World): PlayerState[] {
  return world.players.map((p) => ({
    id: p.id,
    name: p.name,
    skin: p.skin,
    x: Math.round(p.x * 10) / 10,
    y: Math.round(p.y * 10) / 10,
    vx: Math.round(p.vx),
    vy: Math.round(p.vy),
    mass: Math.round(p.mass * 100) / 100,
    level: p.compressionLevel,
    flags:
      (p.boosting ? 1 : 0) |
      (p.regrouping ? 2 : 0) |
      (p.absorbProtected ? 4 : 0) |
      (p.stone ? 8 : 0) |
      (p.blazing ? 16 : 0) |
      (p.burning ? 32 : 0),
    heat: Math.round(p.heat * 100) / 100,
  }));
}
