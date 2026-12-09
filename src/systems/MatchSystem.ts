import type { World } from '../core/World';

/**
 * Matches of `match.seconds` (15 min). In a match the points of all lives of
 * a player add up: a new life starts with the points of the earlier ones
 * (Player.banked), and the king is the player with the most match points.
 * When the time is up, the lives of all players end (the caller scores them
 * first, as for a death), the arena is empty, and the next match starts
 * with 0 points for everybody. The solo game (core/Game) and the server
 * (networking/Room) run it; the tutorial has no match.
 */

/** Starts a new match now (match.seconds 0: it never ends). */
export function startMatch(world: World): void {
  const seconds = world.config.match.seconds;
  world.matchId++;
  world.matchEndsAt = seconds > 0 ? world.time + seconds : Infinity;
}

/** Seconds left in the match (Infinity: no match). */
export function matchLeft(world: World): number {
  return Math.max(0, world.matchEndsAt - world.time);
}

/** True when the time of the match is up. Call it after a step. */
export function matchOver(world: World): boolean {
  return world.time >= world.matchEndsAt;
}

/** All players leave the arena (score them before), and the next match starts. */
export function nextMatch(world: World): void {
  for (const p of world.players.slice()) world.removePlayer(p);
  world.kingId = -1;
  startMatch(world);
}
