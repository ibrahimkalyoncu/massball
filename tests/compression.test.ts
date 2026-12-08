import { describe, expect, it } from 'vitest';
import type { GameConfig } from '../src/core/GameConfig';
import {
  getCompressionLevel,
  gravityLevel,
  gravityMultiplier,
  gravityRange,
  playerRadius,
  thresholdForLevel,
} from '../src/physics/MassModel';
import { addNeutral, CENTER, testConfig, testWorld } from './helpers';

/** The levels are off by default (GameConfig); these tests turn them on. */
const levelsOn = (c: GameConfig): void => {
  c.compression.enabled = true;
};

describe('mass compression', () => {
  const cfg = testConfig(levelsOn);

  it('compresses at every 4x threshold with no maximum level', () => {
    const cases: [number, number][] = [
      [100, 0],
      [399.99, 0],
      [400, 1],
      [1599, 1],
      [1600, 2],
      [6400, 3],
      [25600, 4],
      [102400, 5],
      [409600, 6],
      [1638400, 7],
      [6553600, 8],
      [26214400, 9],
    ];
    for (const [mass, level] of cases) expect(getCompressionLevel(mass, cfg)).toBe(level);
    expect(thresholdForLevel(7, cfg)).toBe(1638400);
  });

  it('reduces the radius at the threshold and grows it again afterwards', () => {
    const before = playerRadius(399.9, 0, cfg);
    const after = playerRadius(400, 1, cfg);
    expect(after).toBeLessThan(before * 0.75);
    expect(playerRadius(1500, 1, cfg)).toBeGreaterThan(after);
  });

  it('keeps mass and radius independent: same mass, different level, different radius', () => {
    expect(playerRadius(1000, 1, cfg)).toBeGreaterThan(playerRadius(1000, 2, cfg));
  });

  it('compresses a player in the world: mass is kept, radius drops, gravity rises, an event is sent', () => {
    const world = testWorld(levelsOn);
    const p = world.createPlayer('p', true, 395, CENTER, CENTER);
    const radiusBefore = p.radius;
    addNeutral(world, CENTER + 5, CENTER, 10);
    world.step();
    expect(p.mass).toBeCloseTo(405, 6);
    expect(p.compressionLevel).toBe(1);
    expect(p.radius).toBeLessThan(radiusBefore);
    expect(gravityMultiplier(p.compressionLevel, world.config)).toBeCloseTo(1.25);
    const events = world.drainEvents().filter((e) => e.type === 'compress');
    expect(events).toHaveLength(1);
  });

  it('is repeatable: one big gain can pass several levels', () => {
    const world = testWorld(levelsOn);
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    addNeutral(world, CENTER + 2, CENTER, 230);
    world.step();
    expect(p.mass).toBeCloseTo(530, 6);
    expect(p.compressionLevel).toBe(1);
    p.mass = 7000;
    world.step();
    expect(p.compressionLevel).toBe(3);
    expect(world.drainEvents().filter((e) => e.type === 'compress')).toHaveLength(3);
  });

  it('keeps the level near the threshold (hysteresis) and drops it only well below', () => {
    const world = testWorld(levelsOn);
    const p = world.createPlayer('p', true, 420, CENTER, CENTER);
    expect(p.compressionLevel).toBe(1);
    p.mass = 350;
    world.step();
    expect(p.compressionLevel).toBe(1);
    p.mass = 260;
    world.step();
    expect(p.compressionLevel).toBe(0);
  });
});

describe('compression levels off (the default)', () => {
  const off = (c: GameConfig): void => {
    c.compression.enabled = false;
  };

  it('grows the radius and the gravity smoothly with the mass, with no level and no compress event', () => {
    const world = testWorld(off);
    const cfg = world.config;
    const p = world.createPlayer('p', true, 100, CENTER, CENTER);
    let radius = p.radius;
    let range = gravityRange(p.mass, p.compressionLevel, cfg);
    for (const mass of [300, 399, 401, 1700, 7000, 30000]) {
      p.mass = mass;
      world.step();
      expect(p.compressionLevel).toBe(0);
      expect(p.radius).toBeGreaterThan(radius);
      const r = gravityRange(p.mass, p.compressionLevel, cfg);
      expect(r).toBeGreaterThan(range);
      radius = p.radius;
      range = r;
    }
    expect(world.drainEvents().some((e) => e.type === 'compress')).toBe(false);
    expect(p.radius).toBeCloseTo(cfg.body.playerBaseRadius * Math.pow(300, cfg.compression.smoothRadiusExponent), 6);
  });

  it('gives the same gravity as the levels at each threshold', () => {
    const on = testConfig(levelsOn);
    const offCfg = testConfig(off);
    for (let level = 0; level <= 4; level++) {
      const mass = thresholdForLevel(level, on);
      expect(gravityRange(mass, 0, offCfg)).toBeCloseTo(gravityRange(mass, level, on), 6);
      expect(gravityLevel(mass, 0, offCfg)).toBeCloseTo(level, 9);
    }
  });
});
