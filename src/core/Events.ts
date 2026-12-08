import type { Kind } from '../entities/Entity';

/** How a player died: absorbed by a heavier player, or crashed by a blazing one (fire mode). */
export type KillCause = 'absorbed' | 'crashed';

/**
 * Things that happened in a simulation tick. The renderer and the HUD read
 * them for effects; a future server would send them to clients.
 */
export type GameEvent =
  | {
      type: 'absorb';
      /** -1: nothing absorbed it, the object only went away (the tutorial clears its rocks). */
      absorberId: number;
      preyId: number;
      preyKind: Kind;
      mass: number;
      x: number;
      y: number;
      preyRadius: number;
      preyColor: number;
    }
  /**
   * A blazing player hit player `targetId`: `mass` broke off at (x, y) toward
   * (nx, ny). `dust` of it burned away. `killed`: the whole target broke.
   */
  | { type: 'crash'; playerId: number; targetId: number; x: number; y: number; nx: number; ny: number; mass: number; dust: number; killed: boolean; color: number }
  /**
   * Player `playerId` bit `mass` off player `targetId` at (x, y); the target
   * lives on and flies away toward (nx, ny).
   */
  | { type: 'bite'; playerId: number; targetId: number; x: number; y: number; nx: number; ny: number; mass: number; color: number }
  | { type: 'playerKilled'; victimId: number; victimName: string; killerId: number; killerName: string; cause: KillCause }
  | { type: 'compress'; playerId: number; level: number; x: number; y: number; radius: number }
  | { type: 'decompress'; playerId: number; level: number }
  | {
      /** A player broke apart after it absorbed another player. */
      type: 'shatter';
      playerId: number;
      x: number;
      y: number;
      /** Broken share of the mass (0..1) and the closing speed of the impact. */
      fraction: number;
      brokenMass: number;
      impactSpeed: number;
      /** Impact direction (unit vector). */
      nx: number;
      ny: number;
    }
  | {
      /** The regroup time ended; `lost` is the mass that did not come back. */
      type: 'regroup';
      playerId: number;
      x: number;
      y: number;
      lost: number;
    }
  | { type: 'repulse'; playerId: number; x: number; y: number; radius: number }
  /** Stone mode starts (`on`, the player took an item) or ends. */
  | { type: 'stone'; playerId: number; x: number; y: number; on: boolean }
  /**
   * A stone player broke pieces off a body: a player (`targetKind` player) or
   * a neutral object. (nx, ny) points from the stone to the body.
   */
  | {
      type: 'smash';
      playerId: number;
      targetId: number;
      targetKind: Kind;
      x: number;
      y: number;
      nx: number;
      ny: number;
      brokenMass: number;
      speed: number;
    }
  /** A player catches fire (`on`, it is fast enough) or its flame goes out. */
  | { type: 'fire'; playerId: number; x: number; y: number; on: boolean }
  /** A blazing player set player `targetId` on fire at the contact point (x, y). */
  | { type: 'burn'; playerId: number; targetId: number; x: number; y: number }
  /**
   * A blazing player closed a loop with its flame trail and the area inside
   * exploded. (x, y): the center of the loop. `radius`: the radius of a circle
   * with the same area. `points`: the loop as x, y pairs in whole units.
   */
  | { type: 'flameRing'; playerId: number; x: number; y: number; radius: number; points: number[] }
  | { type: 'spawn'; playerId: number };
