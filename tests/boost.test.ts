import { describe, expect, it } from 'vitest';
import { Kind } from '../src/entities/Entity';
import { playerMaxSpeed } from '../src/physics/MassModel';
import { CENTER, testWorld } from './helpers';

describe('boost', () => {
  it('burns 5% of the mass per second and keeps the total mass', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 1000, CENTER, CENTER);
    p.command.moveX = 1;
    p.command.boost = true;
    const total = world.totalMass();
    const ticks = world.config.simulation.tickRate; // one second
    for (let i = 0; i < ticks; i++) world.step();
    const expected = 1000 * Math.pow(1 - 0.05 / ticks, ticks);
    expect(p.mass).toBeCloseTo(expected, 3);
    expect(world.totalMass()).toBeCloseTo(total, 6);
    const droplets = world.entities.filter((e) => e.kind === Kind.Neutral);
    expect(droplets.length).toBeGreaterThan(5);
  });

  it('stops by itself at the minimum mass', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 104, CENTER, CENTER);
    p.command.moveX = 1;
    p.command.boost = true;
    for (let i = 0; i < 60 * 30; i++) world.step();
    expect(p.mass).toBeCloseTo(world.config.mass.min, 9);
    expect(p.boosting).toBe(false);
  });

  it('cannot start at the minimum mass', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 100, CENTER, CENTER);
    p.command.boost = true;
    world.step();
    expect(p.boosting).toBe(false);
  });

  it('raises the top speed by the boost multiplier', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 5000, 500, CENTER);
    p.command.moveX = 1;
    p.command.boost = true;
    for (let i = 0; i < 90; i++) world.step(); // ~4 time constants of the drag
    const expected = playerMaxSpeed(p.mass, world.config) * world.config.boost.speedMultiplier;
    expect(p.vx / expected).toBeGreaterThan(0.95);
    expect(p.vx / expected).toBeLessThan(1.05);
  });

  it('releases droplets behind the player that its own gravity ignores for a moment', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 2000, 1000, CENTER);
    p.command.moveX = 1;
    p.command.boost = true;
    for (let i = 0; i < 10; i++) world.step();
    const droplets = world.entities.filter((e) => e.kind === Kind.Neutral);
    expect(droplets.length).toBeGreaterThan(0);
    for (const d of droplets) {
      expect(d.x).toBeLessThan(p.x);
      expect(d.ownerId).toBe(p.id);
    }
  });
});
