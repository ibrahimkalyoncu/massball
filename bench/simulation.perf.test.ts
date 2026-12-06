import { expect, test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Headless benchmark of the simulation (no rendering). It measures the time
 * per 30 Hz tick in Node on this machine. A phone is slower: use the in-game
 * debug overlay (?debug) for numbers on a real device.
 * Run: npm run bench
 */
function run(label: string, cfg: GameConfig, seconds: number): void {
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  bots.spawnBots(cfg.bots.count);
  const dt = world.dt;
  const ticks = Math.round(seconds / dt);

  // Warm-up (JIT).
  for (let i = 0; i < 60; i++) {
    bots.update(dt);
    world.step();
    world.drainEvents();
  }

  const times: number[] = [];
  let kills = 0;
  let compressions = 0;
  for (let i = 0; i < ticks; i++) {
    const t0 = performance.now();
    bots.update(dt);
    world.step();
    times.push(performance.now() - t0);
    for (const e of world.drainEvents()) {
      if (e.type === 'playerKilled') kills++;
      if (e.type === 'compress') compressions++;
    }
  }

  for (const e of world.entities) {
    expect(Number.isFinite(e.x) && Number.isFinite(e.y) && Number.isFinite(e.vx) && Number.isFinite(e.mass)).toBe(true);
  }

  times.sort((a, b) => a - b);
  const avg = times.reduce((s, v) => s + v, 0) / times.length;
  const p95 = times[Math.floor(times.length * 0.95)];
  const max = times[times.length - 1];
  const top = [...world.players].sort((a, b) => b.mass - a.mass).slice(0, 3);
  console.log(
    [
      `[${label}] entities=${world.entities.length} players=${world.players.length} ticks=${ticks}`,
      `  tick ms: avg ${avg.toFixed(2)}  p95 ${p95.toFixed(2)}  max ${max.toFixed(2)}  (budget at 30 Hz: 33.3)`,
      `  kills=${kills} compressions=${compressions}`,
      `  top: ${top.map((p) => `${p.name} ${p.mass.toFixed(0)} L${p.compressionLevel}`).join(', ')}`,
    ].join('\n'),
  );
}

test('default arena: 16 bots', () => {
  run('default', createConfig(), 120);
});

test('stress: 100 bots, 10,000 neutral objects', () => {
  const cfg = createConfig();
  cfg.world.width = 10000;
  cfg.world.height = 10000;
  cfg.bots.count = 100;
  cfg.neutrals.types = [
    // High refill rates keep the count near 10,000 for the whole run.
    { mass: 1, count: 7600, respawnPerSecond: 2000, color: 0xb7c4d1 },
    { mass: 10, count: 1800, respawnPerSecond: 400, color: 0x8fb3c9 },
    { mass: 50, count: 450, respawnPerSecond: 60, color: 0x6f8fa8 },
    { mass: 200, count: 150, respawnPerSecond: 20, color: 0x50657a },
  ];
  cfg.neutrals.maxEntities = 14000;
  run('stress', cfg, 30);
});
