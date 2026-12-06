import { test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { createConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Time per simulation phase in the stress scene (100 bots, ~10,000 neutral
 * objects), measured with the world's built-in profiler.
 * Run: npx vitest run --config bench/vitest.config.ts bench/phases.test.ts --silent=false
 */
test('phase timings, stress scene', () => {
  const cfg = createConfig();
  cfg.world.width = 10000;
  cfg.world.height = 10000;
  cfg.bots.count = 100;
  cfg.neutrals.types = [
    { mass: 1, count: 7600, respawnPerSecond: 2000, color: 0xb7c4d1 },
    { mass: 10, count: 1800, respawnPerSecond: 400, color: 0x8fb3c9 },
    { mass: 50, count: 450, respawnPerSecond: 60, color: 0x6f8fa8 },
    { mass: 200, count: 150, respawnPerSecond: 20, color: 0x50657a },
  ];
  cfg.neutrals.maxEntities = 14000;
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  bots.spawnBots(cfg.bots.count);
  const dt = world.dt;

  const totals = new Map<string, number>();
  const ticks = 600;
  for (let i = 0; i < ticks + 60; i++) {
    if (i === 60) world.profiler = (phase, ms) => totals.set(phase, (totals.get(phase) ?? 0) + ms);
    const t0 = performance.now();
    bots.update(dt);
    if (i >= 60) totals.set('ai', (totals.get('ai') ?? 0) + performance.now() - t0);
    world.step();
    world.drainEvents();
  }
  const sum = [...totals.values()].reduce((a, b) => a + b, 0);
  const lines = [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k.padEnd(14)} ${(v / ticks).toFixed(3)} ms/tick`);
  console.log(
    `entities=${world.entities.length} players=${world.players.length} total=${(sum / ticks).toFixed(2)} ms/tick\n` +
      lines.join('\n'),
  );
});
