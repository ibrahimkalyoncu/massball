import type { World } from '../core/World';
import type { Player } from '../entities/Player';

/** Seconds between two ranking passes (the best rank of each player). */
const RANK_INTERVAL = 1;

/**
 * Counts what each player does in its life (PlayerStats), for the score at
 * its death (core/Score). It reads only the events of this tick and the
 * masses, so the rules do not know about it. It runs at the end of
 * World.step, before the flush: a player that died in this tick still gets
 * the counts of this tick, and the killers and victims of the events can
 * still be found by id.
 *
 * - kills: `playerKilled` events (absorbed or crashed),
 * - bites: `bite` events,
 * - burns: `burn` events,
 * - crashes: `crash` events of a hit that did not kill. A hit that kills
 *   also gives a `playerKilled` event: it counts once, as a kill.
 * - king time: every tick, the heaviest player (the one with the crown),
 * - best rank: once per second, all players by mass.
 * A player at the start mass has no rank and is not king.
 */
export function updateStats(world: World, firstEvent: number, dt: number): void {
  const events = world.events;
  for (let i = firstEvent; i < events.length; i++) {
    const e = events[i];
    switch (e.type) {
      case 'playerKilled': {
        const p = world.getPlayer(e.killerId);
        if (p) p.stats.kills++;
        break;
      }
      case 'bite': {
        const p = world.getPlayer(e.playerId);
        if (p) p.stats.bites++;
        break;
      }
      case 'burn': {
        const p = world.getPlayer(e.playerId);
        if (p) p.stats.burns++;
        break;
      }
      case 'crash': {
        if (e.killed) break;
        const p = world.getPlayer(e.playerId);
        if (p) p.stats.crashes++;
        break;
      }
      default:
        break;
    }
  }

  // The king: the heaviest live player. On equal mass the first in the list
  // wins, as for the crown of the renderer.
  const startMass = world.config.mass.initial;
  let king: Player | null = null;
  for (const p of world.players) {
    if (p.alive && (!king || p.mass > king.mass)) king = p;
  }
  if (king && king.mass > startMass) {
    king.stats.kingTime += dt;
    king.stats.bestRank = 1;
  }

  const every = Math.max(1, Math.round(RANK_INTERVAL * world.config.simulation.tickRate));
  if (world.tick % every === 0) rankPlayers(world, startMass);
}

/**
 * Sets the best rank of every live player from the order by mass. A player
 * at the start mass gets no rank (and no king time): when a match starts
 * all players have the same mass, and only the order of the list would decide.
 */
function rankPlayers(world: World, startMass: number): void {
  // A stable sort: on equal mass the order of the list decides, as for the king.
  const ranked = world.players.filter((p) => p.alive).sort((a, b) => b.mass - a.mass);
  for (let i = 0; i < ranked.length; i++) {
    const p = ranked[i];
    if (p.mass <= startMass) break;
    if (p.stats.bestRank === 0 || i + 1 < p.stats.bestRank) p.stats.bestRank = i + 1;
  }
}
