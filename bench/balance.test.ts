import { test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import type { Player } from '../src/entities/Player';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Balance bench: bots only. It answers two questions:
 *  - Can a small player grow? (life times, how many reach 400 mass, who kills them)
 *  - Is the leader ever in danger? (leader changes, longest reign, mass gap)
 *
 * Run: npx vitest run --config bench/vitest.config.ts bench/balance.test.ts --silent=false
 * Set BALANCE_VARIANTS to a comma list of variant names to run only those.
 */

interface Variant {
  label: string;
  edit: (c: GameConfig) => void;
}

/**
 * The flame ring before the fireball: the loop explodes at once, each player
 * inside loses 35% (a lighter one dies), nobody outside is hurt.
 */
function instantRing(c: GameConfig): void {
  c.fire.ring.fuse = 0;
  c.fire.ring.blastReach = 1;
  c.fire.ring.smallShare = 0.35;
  c.fire.ring.bigShare = 0.35;
}

const VARIANTS: Variant[] = [
  { label: 'current', edit: () => {} },
  // The bots from before the styles: one kind of bot with a random personality.
  { label: 'classic-bots', edit: (c) => (c.bots.styles = { classic: 1 }) },
  { label: 'no-fire', edit: (c) => (c.fire.enabled = false) },
  { label: 'no-ring', edit: (c) => (c.fire.ring.enabled = false) },
  { label: 'ring-instant', edit: instantRing },
  // The fireball with a shorter fuse, a smaller or a bigger blast.
  { label: 'trail-3', edit: (c) => (c.fire.ring.trailTime = 3) },
  { label: 'fuse-2', edit: (c) => (c.fire.ring.fuse = 2) },
  { label: 'reach-2', edit: (c) => (c.fire.ring.blastReach = 2) },
  { label: 'reach-3', edit: (c) => (c.fire.ring.blastReach = 3) },
  // Whole absorption: a caught player always dies.
  { label: 'no-bite', edit: (c) => (c.absorption.biteShare = 0) },
  { label: 'bite-0.3', edit: (c) => (c.absorption.biteShare = 0.3) },
  { label: 'bite-0.5', edit: (c) => (c.absorption.biteShare = 0.5) },
  // The instant ring, with ring pieces as before: 25% breaks off and the pieces fly away from the ring (not to its owner).
  {
    label: 'ring-no-seek',
    edit: (c) => {
      instantRing(c);
      c.fire.ring.smallShare = 0.25;
      c.fire.ring.bigShare = 0.25;
      c.fire.ring.piecePop = 1;
      c.fire.ring.seekTime = 0;
    },
  },
  // The first flame ring trial: a 2 s trail, and only a crossing closes the loop.
  {
    label: 'ring-strict',
    edit: (c) => {
      c.fire.ring.trailTime = 2;
      c.fire.ring.closeReach = -1000;
    },
  },
  { label: 'no-shatter', edit: (c) => (c.shatter.enabled = false) },
  { label: 'no-levels', edit: (c) => (c.compression.enabled = false) },
  { label: 'deep-wells', edit: (c) => (c.gravity.predatorPullFullRatio = 0) },
  // Boost gets no help against gravity and no heat in a well (the rules before boost escape).
  {
    label: 'boost-held',
    edit: (c) => {
      c.gravity.boostGravityScale = 1;
      c.fire.wellHeatTime = Infinity;
    },
  },
  { label: 'no-well-heat', edit: (c) => (c.fire.wellHeatTime = Infinity) },
  { label: 'boost-0.5', edit: (c) => (c.gravity.boostGravityScale = 0.5) },
  // The push before it grew with mass and left a shield.
  {
    label: 'push-old',
    edit: (c) => {
      c.repulsion.massScaleMax = 1;
      c.repulsion.protectionTime = 1.5;
      c.repulsion.shield = false;
      c.repulsion.pushNoHeatTime = 0;
    },
  },
  { label: 'no-shield', edit: (c) => (c.repulsion.shield = false) },
  { label: 'push-flat', edit: (c) => (c.repulsion.massScaleMax = 1) },
  {
    // The rules before fire mode: objects need the absorption ratio, no fire, deep wells.
    label: 'before-fire',
    edit: (c) => {
      c.absorption.neutralRatio = c.absorption.ratio;
      c.fire.enabled = false;
      c.gravity.predatorPullFullRatio = 0;
    },
  },
];

const SEED_ENV = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env?.BALANCE_SEEDS;
/** BALANCE_SEEDS=8 runs seeds 1..8. */
const SEEDS = Array.from({ length: Number(SEED_ENV) || 3 }, (_, i) => i + 1);
const SECONDS = 300;
const GROWN = 400;

interface Totals {
  lives: number;
  deaths: number;
  lifeSum: number;
  early: number;
  grown: number;
  grownTimeSum: number;
  smallDeaths: number;
  smallAtMin: number;
  ratioSum: number;
  giantKills: number;
  /** Small deaths by life time: < 5 s, < 15 s, < 30 s, later. */
  ageBins: number[];
  /** Small deaths by killer / victim mass: < 2, < 4, < 10, more. */
  ratioBins: number[];
  smallBoosting: number;
  victimMassSum: number;
  leaderChanges: number;
  longestReign: number;
  gapSum: number;
  gapN: number;
  fires: number;
  burns: number;
  leaderBurns: number;
  leaderMassSum: number;
  heatedDeaths: number;
  rings: number;
  /** Sum of the fireball radii, players trapped, players hit by a blast, players a blast killed. */
  ringRadiusSum: number;
  trapped: number;
  blastHits: number;
  blastKills: number;
  bites: number;
}

function run(variant: Variant, seed: number, t: Totals): void {
  const cfg = createConfig();
  cfg.world.seed = seed;
  variant.edit(cfg);
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  const rate = cfg.simulation.tickRate;

  const grownAt = new Map<number, number>();
  world.killListeners.push((victim: Player, killer: Player) => {
    t.deaths++;
    const life = world.time - victim.stats.spawnTime;
    t.lifeSum += life;
    if (life < 30) t.early++;
    if (victim.stats.maxMass < GROWN) {
      t.smallDeaths++;
      t.ratioSum += killer.mass / Math.max(1, victim.mass);
      if (killer.mass > victim.mass * 4) t.giantKills++;
      t.ageBins[life < 5 ? 0 : life < 15 ? 1 : life < 30 ? 2 : 3]++;
      const r = killer.mass / Math.max(1, victim.mass);
      t.ratioBins[r < 2 ? 0 : r < 4 ? 1 : r < 10 ? 2 : 3]++;
      if (victim.boosting) t.smallBoosting++;
      t.victimMassSum += victim.mass;
      if (victim.mass < cfg.mass.min + 5) t.smallAtMin++;
      if (victim.heat > 0) t.heatedDeaths++;
    }
  });
  bots.spawnBots(cfg.bots.count);

  let leaderId = -1;
  let reignStart = 0;
  let longest = 0;
  const seen = new Set<number>();
  for (let i = 0; i < SECONDS * rate; i++) {
    bots.update(world.dt);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fire' && e.on) t.fires++;
      if (e.type === 'flameRing') {
        t.rings++;
        t.ringRadiusSum += Math.max(cfg.fire.ring.minRadius, e.radius);
      }
      if (e.type === 'fireball' && e.left >= cfg.fire.ring.fuse - 1e-6) t.trapped += e.trapped.length;
      if (e.type === 'fireballBlast') {
        t.blastHits += e.hits;
        t.blastKills += e.kills;
      }
      if (e.type === 'bite') t.bites++;
      if (e.type === 'burn') {
        t.burns++;
        if (e.targetId === leaderId) t.leaderBurns++;
      }
    }
    for (const p of world.players) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        t.lives++;
      }
      if (p.mass >= GROWN && !grownAt.has(p.id)) {
        grownAt.set(p.id, world.time - p.stats.spawnTime);
        t.grown++;
        t.grownTimeSum += world.time - p.stats.spawnTime;
      }
    }
    if (i % rate === 0) {
      const sorted = [...world.players].sort((a, b) => b.mass - a.mass);
      const leader = sorted[0];
      if (leader && leader.id !== leaderId) {
        if (leaderId !== -1) t.leaderChanges++;
        longest = Math.max(longest, i / rate - reignStart);
        leaderId = leader.id;
        reignStart = i / rate;
      }
      if (leader) t.leaderMassSum += leader.mass;
      if (sorted.length > 1) {
        t.gapSum += sorted[0].mass / sorted[1].mass;
        t.gapN++;
      }
    }
  }
  longest = Math.max(longest, SECONDS - reignStart);
  t.longestReign = Math.max(t.longestReign, longest);
}

function report(label: string, t: Totals): string {
  const pct = (a: number, b: number): string => `${Math.round((a / Math.max(1, b)) * 100)}%`;
  return [
    `${label} (${SEEDS.length} x ${SECONDS} s):`,
    `lives ${t.lives}, deaths ${t.deaths}, avg life of the dead ${(t.lifeSum / Math.max(1, t.deaths)).toFixed(0)} s, dead within 30 s ${pct(t.early, t.deaths)}`,
    `reached ${GROWN}: ${pct(t.grown, t.lives)} of lives, avg ${(t.grownTimeSum / Math.max(1, t.grown)).toFixed(0)} s after spawn`,
    `small deaths (never ${GROWN}) ${t.smallDeaths}, at the minimum mass ${pct(t.smallAtMin, t.smallDeaths)}, killer/victim mass avg ${(t.ratioSum / Math.max(1, t.smallDeaths)).toFixed(1)}x, killer > 4x ${pct(t.giantKills, t.smallDeaths)}`,
    `small deaths by life <5/<15/<30/later s: ${t.ageBins.join('/')}, by killer ratio <2/<4/<10/more: ${t.ratioBins.join('/')}, boosting ${pct(t.smallBoosting, t.smallDeaths)}, avg victim mass ${(t.victimMassSum / Math.max(1, t.smallDeaths)).toFixed(0)}`,
    `leader changes ${t.leaderChanges}, longest reign ${Math.round(t.longestReign)} s, leader/second mass avg ${(t.gapSum / Math.max(1, t.gapN)).toFixed(2)}x`,
    `leader mass avg ${Math.round(t.leaderMassSum / Math.max(1, t.gapN))}, fires ${t.fires}, burns ${t.burns} (on the leader ${t.leaderBurns}), small deaths while hot ${t.heatedDeaths}, bites ${t.bites}`,
    `flame rings ${t.rings} (avg radius ${Math.round(t.ringRadiusSum / Math.max(1, t.rings))}), players trapped ${t.trapped}, hit by a blast ${t.blastHits}, killed by a blast ${t.blastKills}`,
  ].join('\n  ');
}

test('balance: small players and the leader', () => {
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
  const only = env?.BALANCE_VARIANTS;
  const pick = only ? VARIANTS.filter((v) => only.split(',').includes(v.label)) : VARIANTS;
  const out: string[] = [];
  for (const v of pick) {
    const t: Totals = {
      lives: 0, deaths: 0, lifeSum: 0, early: 0, grown: 0, grownTimeSum: 0, smallDeaths: 0, smallAtMin: 0,
      ratioSum: 0, giantKills: 0, ageBins: [0, 0, 0, 0], ratioBins: [0, 0, 0, 0], smallBoosting: 0, victimMassSum: 0, leaderChanges: 0, longestReign: 0, gapSum: 0, gapN: 0, fires: 0, burns: 0, leaderBurns: 0, leaderMassSum: 0, heatedDeaths: 0, rings: 0,
      ringRadiusSum: 0, trapped: 0, blastHits: 0, blastKills: 0, bites: 0,
    };
    for (const seed of SEEDS) run(v, seed, t);
    out.push(report(v.label, t));
  }
  console.log(out.join(String.fromCharCode(10)));
});
