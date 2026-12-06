import type { Kind } from '../entities/Entity';

/**
 * Things that happened in a simulation tick. The renderer and the HUD read
 * them for effects; a future server would send them to clients.
 */
export type GameEvent =
  | {
      type: 'absorb';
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
      type: 'cut';
      attackerId: number;
      targetId: number;
      amount: number;
      x: number;
      y: number;
      nx: number;
      ny: number;
    }
  | { type: 'cutMiss'; playerId: number }
  | { type: 'repulse'; playerId: number; x: number; y: number; radius: number }
  | { type: 'magnetOn'; playerId: number }
  | { type: 'powerUp'; playerId: number; x: number; y: number }
  | { type: 'spawn'; playerId: number };
