import { describe, expect, it } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { World } from '../src/core/World';
import { populateArena } from '../src/systems/SpawnSystem';
import { testConfig } from './helpers';

describe('full simulation with bots', () => {
  it('stays finite and conserves mass when nothing is spawned from outside', () => {
    const cfg = testConfig((c) => {
      c.world.width = 3000;
      c.world.height = 3000;
      c.decay.ratePerSecond = 0.003; // decayed mass goes to the pool and back as droplets
      c.neutrals.types[0].count = 600;
      c.neutrals.types[1].count = 120;
      c.neutrals.types[2].count = 20;
      c.neutrals.types[3].count = 8;
      // Off in the game for now; on here, so the shatter path keeps the mass too.
      c.shatter.enabled = true;
    });
    const world = new World(cfg);
    populateArena(world);
    const bots = new BotManager(world);
    bots.spawnBots(12);
    // From here on, only bot respawns add mass (each adds the initial mass).
    world.drainEvents();
    const start = world.totalMass();
    let spawns = 0;
    let shatters = 0;
    for (let i = 0; i < 30 * 40; i++) {
      bots.update(world.dt);
      world.step();
      for (const e of world.drainEvents()) {
        if (e.type === 'spawn') spawns++;
        if (e.type === 'shatter') shatters++;
      }
    }
    // The bots absorb each other, so the shatter path runs in this test too.
    expect(shatters).toBeGreaterThan(0);
    for (const e of world.entities) {
      expect(Number.isFinite(e.x + e.y + e.vx + e.vy + e.mass)).toBe(true);
      expect(e.mass).toBeGreaterThan(0);
    }
    for (const p of world.players) expect(p.mass).toBeGreaterThanOrEqual(cfg.mass.min - 1e-9);
    expect(world.totalMass()).toBeCloseTo(start + spawns * cfg.mass.initial, 4);
  });

  it('is deterministic for the same seed and inputs', () => {
    const run = (): number[] => {
      const cfg = testConfig((c) => {
        c.world.width = 2500;
        c.world.height = 2500;
        c.neutrals.types[0].count = 300;
        c.neutrals.types[3].count = 5;
      });
      const world = new World(cfg);
      populateArena(world);
      const bots = new BotManager(world);
      bots.spawnBots(6);
      for (let i = 0; i < 300; i++) {
        bots.update(world.dt);
        world.step();
      }
      return world.players.flatMap((p) => [p.x, p.y, p.mass]);
    };
    expect(run()).toEqual(run());
  });
});
