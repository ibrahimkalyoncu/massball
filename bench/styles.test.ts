import { test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { BOT_STYLE_IDS, type BotStyleId } from '../src/ai/BotStyles';
import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Bot styles bench: bots only, the default mix. Per style it shows how the
 * bots of that style live: life time, peak mass, kills, fire and flame
 * rings, time as the leader, and pushes.
 *
 * Run: npm run styles
 * BALANCE_SEEDS=8 runs seeds 1..8. STYLE_RING=instant uses the flame ring
 * before the fireball (the loop explodes at once, 35% for each player inside,
 * nothing outside). STYLE_MIX=classic runs only the bots from
 * before the styles (for a comparison).
 */

interface Row {
  lives: number;
  deaths: number;
  lifeSum: number;
  peakSum: number;
  kills: number;
  bites: number;
  fires: number;
  rings: number;
  /** Players its fireballs trapped, and players their blasts hurt. */
  ringTraps: number;
  ringHits: number;
  burns: number;
  pushes: number;
  leaderTime: number;
  massTime: number;
  samples: number;
}

const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
const SEEDS = Array.from({ length: Number(env?.BALANCE_SEEDS) || 3 }, (_, i) => i + 1);
const SECONDS = 300;

function run(seed: number, rows: Map<BotStyleId, Row>, edit: (c: GameConfig) => void): void {
  const cfg = createConfig();
  cfg.world.seed = seed;
  edit(cfg);
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  const styleOf = new Map<number, BotStyleId>();
  const row = (id: number): Row | undefined => {
    const style = styleOf.get(id);
    return style ? rows.get(style) : undefined;
  };
  world.killListeners.push((victim, killer) => {
    const v = row(victim.id);
    if (v) {
      v.deaths++;
      v.lifeSum += world.time - victim.stats.spawnTime;
    }
    const k = row(killer.id);
    if (k) k.kills++;
  });
  bots.spawnBots(cfg.bots.count);
  const rate = cfg.simulation.tickRate;
  const peak = new Map<number, number>();
  for (let i = 0; i < SECONDS * rate; i++) {
    for (const b of bots.brains) {
      if (b.playerId >= 0 && !styleOf.has(b.playerId)) {
        styleOf.set(b.playerId, b.style.id);
        rows.get(b.style.id)!.lives++;
      }
    }
    bots.update(world.dt);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'fire' && e.on) {
        const r = row(e.playerId);
        if (r) r.fires++;
      } else if (e.type === 'flameRing') {
        const r = row(e.playerId);
        if (r) r.rings++;
      } else if (e.type === 'fireball') {
        const r = row(e.playerId);
        if (r && e.left >= cfg.fire.ring.fuse - 1e-6) r.ringTraps += e.trapped.length;
      } else if (e.type === 'fireballBlast') {
        const r = row(e.playerId);
        if (r) r.ringHits += e.hits;
      } else if (e.type === 'burn') {
        const r = row(e.playerId);
        if (r) r.burns++;
      } else if (e.type === 'bite') {
        const r = row(e.playerId);
        if (r) r.bites++;
      } else if (e.type === 'repulse') {
        const r = row(e.playerId);
        if (r) r.pushes++;
      }
    }
    for (const p of world.players) peak.set(p.id, Math.max(peak.get(p.id) ?? 0, p.mass));
    if (i % rate === 0) {
      let leader = world.players[0];
      for (const p of world.players) if (p.mass > leader.mass) leader = p;
      for (const p of world.players) {
        const r = row(p.id);
        if (!r) continue;
        r.massTime += p.mass;
        r.samples++;
        if (p === leader) r.leaderTime++;
      }
    }
  }
  for (const [id, m] of peak) {
    const r = row(id);
    if (r) r.peakSum += m;
  }
}

test('bot styles: how each style lives', () => {
  const mix = env?.STYLE_MIX;
  const instant = env?.STYLE_RING === 'instant';
  const edit = (c: GameConfig): void => {
    if (mix) c.bots.styles = { [mix]: 1 };
    if (instant) {
      c.fire.ring.fuse = 0;
      c.fire.ring.blastReach = 1;
      c.fire.ring.smallShare = 0.35;
      c.fire.ring.bigShare = 0.35;
    }
  };
  const rows = new Map<BotStyleId, Row>();
  for (const id of BOT_STYLE_IDS) {
    rows.set(id, { lives: 0, deaths: 0, lifeSum: 0, peakSum: 0, kills: 0, bites: 0, fires: 0, rings: 0, ringTraps: 0, ringHits: 0, burns: 0, pushes: 0, leaderTime: 0, massTime: 0, samples: 0 });
  }
  for (const seed of SEEDS) run(seed, rows, edit);
  const out = [`styles (${SEEDS.length} x ${SECONDS} s)${mix ? `, only ${mix}` : ''}${instant ? ', instant ring' : ''}:`];
  out.push('style      lives  avg life  avg peak  avg mass  kills  bites  fires  burns  rings (trap/hit)  pushes  leader s');
  const pad = (v: string | number, n: number): string => String(v).padStart(n);
  for (const [id, r] of rows) {
    if (r.lives === 0) continue;
    out.push(
      `${id.padEnd(10)} ${pad(r.lives, 5)} ${pad((r.lifeSum / Math.max(1, r.deaths)).toFixed(0), 8)}s ${pad((r.peakSum / r.lives).toFixed(0), 9)} ${pad((r.massTime / Math.max(1, r.samples)).toFixed(0), 9)} ${pad(r.kills, 6)} ${pad(r.bites, 6)} ${pad(r.fires, 6)} ${pad(r.burns, 6)} ${pad(`${r.rings} (${r.ringTraps}/${r.ringHits})`, 17)} ${pad(r.pushes, 7)} ${pad(r.leaderTime, 9)}`,
    );
  }
  console.log(out.join(String.fromCharCode(10)));
});
