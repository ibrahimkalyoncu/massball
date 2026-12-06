import { describe, expect, it } from 'vitest';
import { Kind } from '../src/entities/Entity';
import { useMassCutter, useRepulsion } from '../src/systems/CombatSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

describe('mass cutter', () => {
  it('removes 9% of a larger player and turns it into droplets', () => {
    const world = testWorld();
    const attacker = world.createPlayer('a', true, 150, CENTER, CENTER);
    const target = world.createPlayer('t', true, 1000, CENTER + 120, CENTER);
    const total = world.totalMass();
    expect(useMassCutter(world, attacker)).toBe(true);
    world.flush();
    expect(target.mass).toBeCloseTo(910, 6);
    const droplets = world.entities.filter((e) => e.kind === Kind.Neutral);
    const dropletMass = droplets.reduce((s, d) => s + d.mass, 0);
    expect(dropletMass).toBeCloseTo(90, 6);
    expect(world.totalMass()).toBeCloseTo(total, 6);
    expect(attacker.cutterCooldown).toBe(world.config.massCutter.cooldown);
    // Droplets fly toward the attacker's side.
    for (const d of droplets) expect(d.vx).toBeLessThan(0);
  });

  it('respects the cooldown and the protection against repeated attacks', () => {
    const world = testWorld();
    const a = world.createPlayer('a', true, 150, CENTER, CENTER);
    const b = world.createPlayer('b', true, 150, CENTER, CENTER + 200);
    const target = world.createPlayer('t', true, 1000, CENTER + 120, CENTER + 100);
    expect(useMassCutter(world, a)).toBe(true);
    expect(useMassCutter(world, a)).toBe(false); // cooldown
    expect(useMassCutter(world, b)).toBe(false); // target is protected
    expect(target.mass).toBeCloseTo(910, 6);
  });

  it('needs a larger target in range and does not start the cooldown on a miss', () => {
    const world = testWorld();
    const a = world.createPlayer('a', true, 500, CENTER, CENTER);
    world.createPlayer('small', true, 200, CENTER + 100, CENTER);
    world.createPlayer('far', true, 5000, CENTER + 2000, CENTER);
    expect(useMassCutter(world, a)).toBe(false);
    expect(a.cutterCooldown).toBe(0);
  });

  it('never cuts a player below the minimum mass', () => {
    const world = testWorld();
    const a = world.createPlayer('a', true, 100, CENTER, CENTER);
    const t = world.createPlayer('t', true, 104, CENTER + 60, CENTER);
    useMassCutter(world, a);
    expect(t.mass).toBeGreaterThanOrEqual(world.config.mass.min);
  });
});

describe('repulsion', () => {
  it('pushes nearby bodies away, protects the player and starts the cooldown', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    const n = addNeutral(world, CENTER + 80, CENTER, 10);
    const big = world.createPlayer('big', true, 3000, CENTER - 120, CENTER);
    world.flush();
    world.hash.build(world.entities);
    expect(useRepulsion(world, p)).toBe(true);
    expect(n.vx).toBeGreaterThan(0);
    expect(big.vx).toBeLessThan(0);
    // Recoil from the heavier body pushes the player away from it.
    expect(p.vx).toBeGreaterThan(0);
    expect(p.absorbProtected).toBe(true);
    expect(p.repulseCooldown).toBe(world.config.repulsion.cooldown);
    expect(useRepulsion(world, p)).toBe(false);
  });

  it('protects against absorption while active', () => {
    const world = testWorld();
    world.createPlayer('big', true, 3000, CENTER, CENTER);
    const p = world.createPlayer('p', true, 200, CENTER + 5, CENTER);
    p.repulseProtection = 1;
    world.step();
    expect(p.alive).toBe(true);
  });
});

describe('magnet', () => {
  it('is collected from the map, stored and activated by hand', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 200, CENTER, CENTER);
    world.spawnPowerUp(CENTER + 5, CENTER);
    world.step();
    expect(p.magnets).toBe(1);
    expect(p.magnetActive).toBe(false);
    p.command.magnet = true;
    world.step();
    expect(p.magnets).toBe(0);
    expect(p.magnetActive).toBe(true);
    expect(p.magnetTimer).toBeCloseTo(world.config.magnet.duration, 6);
  });
});
