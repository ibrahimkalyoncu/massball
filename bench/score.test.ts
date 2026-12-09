import { test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import type { BotStyleId } from '../src/ai/BotStyles';
import { createConfig } from '../src/core/GameConfig';
import { lifeStats, scoreLife, type LifeScore, type LifeStats, type ScoreConfig, type ScorePartId } from '../src/core/Score';
import { World } from '../src/core/World';
import type { Player } from '../src/entities/Player';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Score bench: bots only, the default mix. Every life that ends gets its
 * score (core/Score, the weights of `score` in GameConfig), as a human
 * would at its death. It prints the spread of the scores, the share of each
 * part in all points, the average per bot style and the best lives.
 *
 * Run: npx vitest run --config bench/vitest.config.ts bench/score.test.ts --silent=false
 * BALANCE_SEEDS=8 runs seeds 1..8. SCORE_WEIGHTS (JSON) changes weights of `score`.
 */

interface Life {
  style: BotStyleId | '?';
  stats: LifeStats;
  score: LifeScore;
  /** Still alive at the end of the match (scored as if it died then). */
  open: boolean;
}

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const SEEDS = Array.from({ length: Number(env?.BALANCE_SEEDS) || 3 }, (_, i) => i + 1);
const SECONDS = 300;
/** Other weights to compare, for example SCORE_WEIGHTS='{"perBurn":10,"perCrash":20}'. */
const WEIGHTS = JSON.parse(env?.SCORE_WEIGHTS || '{}') as Partial<ScoreConfig>;
const PARTS: ScorePartId[] = ['mass', 'rank', 'king', 'kills', 'bites', 'burns', 'crashes', 'time'];

function run(seed: number, lives: Life[]): void {
  const cfg = createConfig();
  cfg.world.seed = seed;
  Object.assign(cfg.score, WEIGHTS);
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  const styleOf = new Map<number, BotStyleId>();
  let dead: Player[] = [];
  world.killListeners.push((victim) => dead.push(victim));
  bots.spawnBots(cfg.bots.count);
  const record = (p: Player, time: number, open: boolean): void => {
    const stats = lifeStats(p, time);
    lives.push({ style: styleOf.get(p.id) ?? '?', stats, score: scoreLife(stats, cfg.score), open });
  };
  for (let i = 0; i < SECONDS * cfg.simulation.tickRate; i++) {
    for (const b of bots.brains) if (b.playerId >= 0 && !styleOf.has(b.playerId)) styleOf.set(b.playerId, b.style.id);
    bots.update(world.dt);
    world.step();
    world.drainEvents();
    // The stats of a life are complete after the step of its death.
    for (const p of dead) record(p, world.time - world.dt, false);
    dead = [];
  }
  for (const p of world.players) record(p, world.time, true);
}

function points(life: Life, id: ScorePartId): number {
  return life.score.parts.find((p) => p.id === id)?.points ?? 0;
}

function percentile(sorted: number[], q: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
}

test('score of each bot life', () => {
  const lives: Life[] = [];
  for (const seed of SEEDS) run(seed, lives);
  const nl = String.fromCharCode(10);
  const pad = (v: string | number, n: number): string => String(v).padStart(n);
  const totals = lives.map((l) => l.score.total).sort((a, b) => a - b);
  const open = lives.filter((l) => l.open).length;
  const out = [`score of ${lives.length} lives (${SEEDS.length} x ${SECONDS} s of bots; ${open} still alive at the end, scored then):`];
  out.push(
    `score: p25 ${percentile(totals, 0.25)}, median ${percentile(totals, 0.5)}, p75 ${percentile(totals, 0.75)}, p90 ${percentile(totals, 0.9)}, max ${totals[totals.length - 1] ?? 0}, ` +
      `average ${(totals.reduce((a, b) => a + b, 0) / Math.max(1, totals.length)).toFixed(0)}`,
  );
  const ended = lives.filter((l) => !l.open).map((l) => l.score.total).sort((a, b) => a - b);
  out.push(`lives that ended: ${ended.length}, median ${percentile(ended, 0.5)}, p90 ${percentile(ended, 0.9)}, max ${ended[ended.length - 1] ?? 0}`);
  const all = totals.reduce((a, b) => a + b, 0);
  out.push(`share of all points: ${PARTS.map((id) => `${id} ${((lives.reduce((s, l) => s + points(l, id), 0) / Math.max(1, all)) * 100).toFixed(0)}%`).join(', ')}`);

  out.push('', `style      lives  avg score  ${PARTS.map((id) => pad(id, 7)).join(' ')}`);
  const styles = [...new Set(lives.map((l) => l.style))];
  for (const style of styles) {
    const list = lives.filter((l) => l.style === style);
    const avg = (f: (l: Life) => number): string => (list.reduce((s, l) => s + f(l), 0) / list.length).toFixed(0);
    out.push(`${style.padEnd(10)} ${pad(list.length, 5)} ${pad(avg((l) => l.score.total), 10)}  ${PARTS.map((id) => pad(avg((l) => points(l, id)), 7)).join(' ')}`);
  }

  const describe = (l: Life): string =>
    `${l.style}${l.open ? ' (alive)' : ''}: ${l.score.total} = ${l.score.parts.map((p) => `${p.label} ${p.value} +${p.points}`).join(', ')}`;
  const byScore = [...lives].sort((a, b) => b.score.total - a.score.total);
  out.push('', 'best lives:');
  for (const l of byScore.slice(0, 3)) out.push(`  ${describe(l)}`);
  const median = byScore[Math.floor(byScore.length / 2)];
  if (median) out.push('a median life:', `  ${describe(median)}`);
  const kings = byScore.filter((l) => l.stats.bestRank === 1);
  out.push(`lives that were king: ${kings.length}; their median score ${kings[Math.floor(kings.length / 2)]?.score.total ?? 0}`);
  console.log(out.join(nl));
});
