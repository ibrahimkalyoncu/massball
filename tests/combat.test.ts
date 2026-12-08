import { describe, expect, it } from 'vitest';
import { shieldRadius } from '../src/physics/MassModel';
import { applyShields, useRepulsion } from '../src/systems/CombatSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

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

  it('pushes harder and farther when the player is heavier', () => {
    const push = (pusherMass: number, gap: number): { vx: number; maxSpeed: number } => {
      const world = testWorld();
      const p = world.createPlayer('p', true, pusherMass, CENTER, CENTER);
      const v = world.createPlayer('v', true, 100, CENTER, CENTER);
      v.setPosition(CENTER + p.radius + v.radius + gap, CENTER);
      world.flush();
      world.hash.build(world.entities);
      useRepulsion(world, p);
      return { vx: v.vx, maxSpeed: v.pushedMaxSpeed };
    };
    const small = push(100, 10);
    const big = push(10000, 10);
    expect(big.vx).toBeGreaterThan(small.vx * 2);
    expect(big.maxSpeed).toBeGreaterThan(small.maxSpeed * 2);
    // 350 units from the body edge: out of the normal reach, in the reach of a giant.
    expect(push(100, 350).vx).toBe(0);
    expect(push(10000, 350).vx).toBeGreaterThan(0);
  });

  it('throws a small player out of a giant well, and the push does not set it on fire', () => {
    const world = testWorld();
    const giant = world.createPlayer('giant', true, 10000, CENTER, CENTER);
    const v = world.createPlayer('v', true, 100, CENTER, CENTER);
    v.setPosition(CENTER + giant.radius + v.radius + 10, CENTER);
    world.step();
    giant.spawnProtection = 0;
    v.spawnProtection = 0;
    const range = giant.gravityRange;
    giant.command.repulse = true;
    let hot = false;
    for (let i = 0; i < 60; i++) {
      world.step();
      hot ||= v.blazing;
    }
    expect(v.alive).toBe(true);
    expect(hot).toBe(false);
    expect(Math.hypot(v.x - giant.x, v.y - giant.y)).toBeGreaterThan(range);
  });

  it('keeps other players out of the shield ring after a push', () => {
    const world = testWorld();
    const s = world.createPlayer('s', true, 3000, CENTER, CENTER);
    const t = world.createPlayer('t', true, 200, CENTER + 200, CENTER);
    s.repulseProtection = world.config.repulsion.protectionTime;
    const ring = shieldRadius(s.mass, s.radius, world.config);
    // The other player runs at the shielded one at full boost.
    let closest = Infinity;
    for (let i = 0; i < 100; i++) {
      t.command.moveX = -1;
      t.command.moveY = 0;
      t.command.boost = true;
      world.step();
      if (s.repulseProtection > 0) closest = Math.min(closest, Math.hypot(t.x - s.x, t.y - s.y) - t.radius);
    }
    expect(closest).toBeGreaterThan(ring - 1);
    expect(closest).toBeLessThan(ring + 5); // it reached the ring
    // After the shield it can come close again (and the shielded player may absorb it).
    expect(s.repulseProtection).toBe(0);
    expect(!t.alive || Math.hypot(t.x - s.x, t.y - s.y) - t.radius < ring).toBe(true);
  });

  it('keeps fireballs out: a shielded player neither burns nor breaks', () => {
    for (const targetMass of [3000, 200]) {
      const world = testWorld();
      const target = world.createPlayer('target', true, targetMass, CENTER, CENTER);
      const fire = world.createPlayer('fire', true, 1000, CENTER - 600, CENTER);
      world.flush();
      world.hash.build(world.entities);
      target.spawnProtection = 0;
      fire.spawnProtection = 0;
      useRepulsion(world, target);
      for (let i = 0; i < 45; i++) {
        fire.heat = 1;
        fire.blazing = true;
        fire.vx = 1500;
        fire.vy = 0;
        world.step();
      }
      expect(target.alive).toBe(true);
      expect(target.burnTimer).toBe(0);
      expect(target.mass).toBeCloseTo(targetMass, 6);
    }
  });

  it('has no ring when the shield is off', () => {
    const world = testWorld((c) => (c.repulsion.shield = false));
    const s = world.createPlayer('s', true, 3000, CENTER, CENTER);
    const t = world.createPlayer('t', true, 2000, CENTER + s.radius + 30, CENTER);
    t.setPosition(CENTER + s.radius + 30, CENTER);
    s.repulseProtection = 1;
    const before = t.x;
    applyShields(world);
    expect(t.x).toBe(before);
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
