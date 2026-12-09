import { liveScore } from '../core/Score';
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
 * - traps: `fireball` events when a fireball forms, for the owner,
 * - fireball kills, hits and damage (the mass broken off): `fireballBlast`
 *   events, for the owner.
 * - points: every tick, the match points (Player.score: the earlier lives
 *   of the match and this life so far),
 * - king time: every tick, the player with the most match points (the king, with
 *   the crown: World.kingId),
 * - best rank: once per second, all players by points.
 * A player that never grew past the start mass has no rank and is not king:
 * when a match starts, all players have about the same points.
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
      case 'fireball': {
        if (!e.formed || e.trapped.length === 0) break;
        const p = world.getPlayer(e.playerId);
        if (p) p.stats.traps += e.trapped.length;
        break;
      }
      case 'fireballBlast': {
        const p = world.getPlayer(e.playerId);
        if (p) {
          p.stats.ringKills += e.kills;
          p.stats.ringHits += e.hits - e.kills;
          for (const v of e.victims ?? []) p.stats.ringDamage += v.mass;
        }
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

  // The points, and the king: the most points. On equal points the first in
  // the list wins.
  const cfg = world.config;
  const startMass = cfg.mass.initial;
  let king: Player | null = null;
  for (const p of world.players) {
    if (!p.alive) continue;
    p.score = p.banked + liveScore(p, world.time, cfg.score);
    if (p.stats.maxMass > startMass && (!king || p.score > king.score)) king = p;
  }
  world.kingId = king ? king.id : -1;
  if (king) {
    king.stats.kingTime += dt;
    king.stats.bestRank = 1;
    king.score = king.banked + liveScore(king, world.time, cfg.score);
  }

  const every = Math.max(1, Math.round(RANK_INTERVAL * cfg.simulation.tickRate));
  if (world.tick % every === 0) rankPlayers(world, startMass);
}

/** Sets the best rank of every live player that grew past the start mass, from the order by points. */
function rankPlayers(world: World, startMass: number): void {
  // A stable sort: on equal points the order of the list decides, as for the king.
  const ranked = world.players.filter((p) => p.alive && p.stats.maxMass > startMass).sort((a, b) => b.score - a.score);
  for (let i = 0; i < ranked.length; i++) {
    const p = ranked[i];
    if (p.stats.bestRank === 0 || i + 1 < p.stats.bestRank) p.stats.bestRank = i + 1;
  }
}
