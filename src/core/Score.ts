import type { Player } from '../entities/Player';
import type { GameConfig } from './GameConfig';

export type ScoreConfig = GameConfig['score'];

/**
 * The stats of one life, as the score uses them. Plain numbers: the server
 * sends them in the death message (networking/Protocol), and it can compute
 * and keep the same score later (leaderboards).
 */
export interface LifeStats {
  /** Peak mass, in whole units. */
  peakMass: number;
  /** Seconds from the spawn to the death (steps of 0.1 s). */
  timeAlive: number;
  /** Best rank by points (1 = the king); 0 = not ranked. */
  bestRank: number;
  /** Seconds as the king, the player with the most points (steps of 0.1 s). */
  kingTime: number;
  kills: number;
  bites: number;
  burns: number;
  /** Fire hits that broke pieces off a player that lived on. */
  crashes: number;
  /** Players killed by the blast of a fireball of this player (also counted in `kills`). */
  ringKills: number;
  /** Players hurt by the blast of a fireball of this player that lived on. */
  ringHits: number;
  /** Players trapped in a fireball of this player. */
  traps: number;
  /** Mass that the blasts of this player's fireballs broke off other players (the killed ones too). */
  ringDamage: number;
}

export const LIFE_STAT_KEYS = ['peakMass', 'timeAlive', 'bestRank', 'kingTime', 'kills', 'bites', 'burns', 'crashes', 'ringKills', 'ringHits', 'traps', 'ringDamage'] as const satisfies readonly (keyof LifeStats)[];

export type ScorePartId = 'mass' | 'rank' | 'king' | 'kills' | 'ringKills' | 'ringHits' | 'traps' | 'ringDamage' | 'bites' | 'burns' | 'crashes' | 'time';

export interface ScorePart {
  id: ScorePartId;
  /** Short name for the death screen. */
  label: string;
  /** The stat that gave the points: a mass, seconds, a count or the rank. */
  value: number;
  points: number;
}

export interface LifeScore {
  /** Whole points: the sum of the parts. */
  total: number;
  /** The parts that gave points, the biggest first. */
  parts: ScorePart[];
}

/** Times in steps of 0.1 s: the same numbers on the server and the client. */
function tenths(seconds: number): number {
  return Math.round(seconds * 10) / 10;
}

/** The stats of the life of `p` at world time `time` (its death). */
export function lifeStats(p: Player, time: number): LifeStats {
  const s = p.stats;
  return {
    peakMass: Math.round(s.maxMass),
    timeAlive: tenths(Math.max(0, time - s.spawnTime)),
    bestRank: s.bestRank,
    kingTime: tenths(s.kingTime),
    kills: s.kills,
    bites: s.bites,
    burns: s.burns,
    crashes: s.crashes,
    ringKills: s.ringKills,
    ringHits: s.ringHits,
    traps: s.traps,
    ringDamage: Math.round(s.ringDamage),
  };
}

/** A finite number that is not negative, else 0 (a bad value gives no points). */
function clean(v: number): number {
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * The score of one life: each stat times its weight in `cfg`, each part
 * rounded to whole points. Pure: the client and the server get the same
 * result from the same stats and config.
 */
export function scoreLife(stats: LifeStats, cfg: ScoreConfig): LifeScore {
  const rank = Math.floor(clean(stats.bestRank));
  const all: ScorePart[] = [
    part('mass', 'Peak mass', stats.peakMass, cfg.perPeakMass),
    { id: 'rank', label: 'Best rank', value: rank, points: rankPoints(rank, cfg) },
    part('king', 'King', stats.kingTime, cfg.perKingSecond),
    part('ringKills', 'Fireball kills', stats.ringKills, cfg.perRingKill),
    part('ringHits', 'Fireball hits', stats.ringHits, cfg.perRingHit),
    part('traps', 'Traps', stats.traps, cfg.perTrap),
    part('ringDamage', 'Fireball damage', stats.ringDamage, cfg.perRingDamage),
    part('kills', 'Kills', stats.kills, cfg.perKill),
    part('bites', 'Bites', stats.bites, cfg.perBite),
    part('burns', 'Burns', stats.burns, cfg.perBurn),
    part('crashes', 'Crashes', stats.crashes, cfg.perCrash),
    part('time', 'Time', stats.timeAlive, cfg.perSecondAlive),
  ];
  // Stable sort: equal parts keep the order above.
  const parts = all.filter((p) => p.points !== 0).sort((a, b) => b.points - a.points);
  let total = 0;
  for (const p of parts) total += p.points;
  return { total, parts };
}

function part(id: ScorePartId, label: string, value: number, weight: number): ScorePart {
  const v = clean(value);
  return { id, label, value: v, points: points(v, weight) };
}

function points(value: number, weight: number): number {
  return Math.round(clean(value) * weight);
}

function rankPoints(rank: number, cfg: ScoreConfig): number {
  const r = Math.floor(clean(rank));
  return r >= 1 ? Math.round(cfg.rankBonus[r - 1] ?? 0) : 0;
}

/**
 * The points of the life of `p` so far, at world time `time`: the same total
 * as scoreLife(lifeStats(p, time), cfg), without new objects (StatsSystem
 * calls it for every player in every tick).
 */
export function liveScore(p: Player, time: number, cfg: ScoreConfig): number {
  const s = p.stats;
  return (
    points(Math.round(s.maxMass), cfg.perPeakMass) +
    rankPoints(s.bestRank, cfg) +
    points(tenths(s.kingTime), cfg.perKingSecond) +
    points(s.ringKills, cfg.perRingKill) +
    points(s.ringHits, cfg.perRingHit) +
    points(s.traps, cfg.perTrap) +
    points(Math.round(s.ringDamage), cfg.perRingDamage) +
    points(s.kills, cfg.perKill) +
    points(s.bites, cfg.perBite) +
    points(s.burns, cfg.perBurn) +
    points(s.crashes, cfg.perCrash) +
    points(tenths(Math.max(0, time - s.spawnTime)), cfg.perSecondAlive)
  );
}
