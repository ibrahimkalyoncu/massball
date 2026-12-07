import { describe, expect, it } from 'vitest';
import { playerMaxSpeed } from '../src/physics/MassModel';
import { SpatialHash } from '../src/physics/SpatialHash';
import { Random } from '../src/core/Random';
import { addNeutral, CENTER, testConfig, testWorld } from './helpers';

describe('movement', () => {
  it('keeps the full speed up to 400 mass, then follows speed = baseSpeed * (400 / mass)^0.12', () => {
    const cfg = testConfig();
    expect(playerMaxSpeed(100, cfg)).toBeCloseTo(670, 9);
    expect(playerMaxSpeed(400, cfg)).toBeCloseTo(670, 9);
    expect(playerMaxSpeed(1600, cfg)).toBeCloseTo(670 * Math.pow(400 / 1600, 0.12), 9);
    expect(playerMaxSpeed(400, cfg)).toBeGreaterThan(playerMaxSpeed(1600, cfg));
  });

  it('reaches the top speed through forces (terminal velocity), not by setting it', () => {
    for (const mass of [100, 1600, 25600]) {
      const world = testWorld();
      const p = world.createPlayer('p', true, mass, 500, CENTER);
      p.command.moveX = 1;
      world.step();
      expect(p.vx).toBeLessThan(playerMaxSpeed(mass, world.config) * 0.5); // momentum: not instant
      for (let i = 0; i < 300; i++) world.step();
      expect(p.vx).toBeCloseTo(playerMaxSpeed(mass, world.config), 0);
    }
  });

  it('keeps momentum after the input stops', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 100, 500, CENTER);
    p.command.moveX = 1;
    for (let i = 0; i < 60; i++) world.step();
    p.command.moveX = 0;
    world.step();
    expect(p.vx).toBeGreaterThan(100);
  });

  it('keeps bodies inside the arena', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 100, 30, 30);
    p.command.moveX = -1;
    p.command.moveY = -1;
    for (let i = 0; i < 90; i++) world.step();
    expect(p.x).toBeGreaterThanOrEqual(0);
    expect(p.y).toBeGreaterThanOrEqual(0);
  });
});

describe('spatial hash', () => {
  it('returns every entity within the query radius', () => {
    const world = testWorld();
    const rng = new Random(7);
    for (let i = 0; i < 600; i++) addNeutral(world, rng.range(0, 8000), rng.range(0, 8000), 1);
    const hash = new SpatialHash(0, 0, 8000, 8000, 128);
    hash.build(world.entities);
    const out: number[] = [];
    for (let q = 0; q < 50; q++) {
      const x = rng.range(-100, 8100);
      const y = rng.range(-100, 8100);
      const r = rng.range(10, 900);
      hash.query(x, y, r, out);
      const found = new Set(out);
      world.entities.forEach((e, i) => {
        if (Math.hypot(e.x - x, e.y - y) <= r) expect(found.has(i)).toBe(true);
      });
    }
  });
});
