import type { Kind } from '../entities/Entity';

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
  | { type: 'playerKilled'; victimId: number; victimName: string; killerId: number; killerName: string }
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
  | { type: 'spawn'; playerId: number };
