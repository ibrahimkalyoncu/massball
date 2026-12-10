import type { Kind } from '../entities/Entity';

/** How a player died: absorbed by a heavier player, or crashed by a blazing one (fire mode). */
/** 'time': the match ended (no killer; the death info names the player itself). */
export type KillCause = 'absorbed' | 'crashed' | 'time';

/**
 * Things that happened in a simulation tick. The renderer and the HUD read
 * them for effects; the multiplayer server sends them to the clients as JSON
 * (networking/Room). Old clients ignore event types they do not know.
 */
export type GameEvent =
  | {
      type: 'absorb';
      /** -1: nothing absorbed it, the object only went away (the tutorial clears its rocks and a Giant that leaves). */
      absorberId: number;
      /** -1: food that was not in the world (the tutorial shows the food that a slime gets). */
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
   * A blazing player closed a loop with its flame trail: the area becomes a
   * fireball (the 'fireball' event follows). (x, y): the center of the loop.
   * `radius`: the radius of a circle with the same area. `points`: the loop
   * as x, y pairs in whole units.
   */
  | { type: 'flameRing'; playerId: number; x: number; y: number; radius: number; points: number[] }
  /**
   * Fireball `id` of player `playerId` counts down: it comes when the
   * fireball forms and again at each whole second of the countdown. It shows
   * the number Math.ceil(`left`) and explodes `left` s later (the
   * 'fireballBlast' event). (x, y) and `radius`: the fireball. `reach`: the
   * radius of the blast. `trapped`: the players that cannot leave it.
   * `formed`: true in the first event, when the fireball forms (the trap
   * counts for the score then).
   */
  | { type: 'fireball'; id: number; playerId: number; x: number; y: number; radius: number; reach: number; left: number; trapped: number[]; formed?: boolean }
  /**
   * Fireball `id` exploded. The blast hurt `hits` players (within `reach` of
   * (x, y)), and `kills` of them broke and died. The crash, burn and
   * playerKilled events of the blast follow it. `victims`: the players it
   * hurt, with their names (a killed one is gone when the client reads it)
   * and the mass the blast broke off each (all of it for a killed one).
   */
  | {
      type: 'fireballBlast';
      id: number;
      playerId: number;
      x: number;
      y: number;
      radius: number;
      reach: number;
      hits: number;
      kills: number;
      victims?: { id: number; name: string; killed: boolean; mass: number }[];
    }
  | { type: 'spawn'; playerId: number };
