import { describe, expect, it } from 'vitest';
import type { World } from '../src/core/World';
import type { Entity } from '../src/entities/Entity';
import { accumulateGravity, prepareGravity } from '../src/physics/GravitySystem';
import { gravityMultiplier, gravityRange, playerRadius, rangeFalloff } from '../src/physics/MassModel';
import { prepareMovement } from '../src/systems/MovementSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

/** Runs only the gravity phase and returns nothing; results are in e.gx / e.gy. */
function computeGravity(world: World): void {
  world.flush();
  world.hash.build(world.entities);
  prepareMovement(world, world.dt);
  prepareGravity(world);
  accumulateGravity(world);
}

describe('gravity', () => {
  it('pulls two bodies toward each other and moves them only in the integration step', () => {
    const world = testWorld();
    const a = world.createPlayer('a', true, 100, CENTER, CENTER);
    const b = world.createPlayer('b', true, 100, CENTER + 150, CENTER);
    world.step();
    expect(a.vx).toBeGreaterThan(0);
    expect(b.vx).toBeLessThan(0);
    expect(a.x).toBeGreaterThan(CENTER);
    expect(b.x).toBeLessThan(CENTER + 150);
  });

  it('matches F = G (m1 m2)^1.2 / (d² + softening²) for a neutral target inside the full-strength zone', () => {
    const world = testWorld();
    const src = world.createPlayer('src', true, 100, CENTER, CENTER);
    const d = 60; // inside the source's full-strength zone and the target's own range
    const t = addNeutral(world, CENTER + d, CENTER, 1);
    computeGravity(world);
    const cfg = world.config;
    const r = playerRadius(100, 0, cfg);
    const soft2 = cfg.gravity.softening ** 2 + (r * cfg.gravity.softeningRadiusFactor) ** 2;
    const expected = (cfg.gravity.G * Math.pow(100 * 1, cfg.gravity.exponent)) / (d * d + soft2) / t.mass;
    expect(t.gx).toBeCloseTo(-expected, 6);
    expect(t.gy).toBeCloseTo(0, 9);
    expect(src.gx).toBeGreaterThan(0); // the target pulls back on the source
  });

  it('sums the forces of several sources as vectors', () => {
    const pos = { x: CENTER, y: CENTER };
    const single = (dx: number, dy: number): Entity => {
      const w = testWorld();
      w.createPlayer('s', true, 150, pos.x + dx, pos.y + dy);
      const t = addNeutral(w, pos.x, pos.y, 1);
      computeGravity(w);
      return t;
    };
    const a = single(100, 0);
    const b = single(0, -130);
    const c = single(-90, 60);

    const world = testWorld();
    world.createPlayer('a', true, 150, pos.x + 100, pos.y);
    world.createPlayer('b', true, 150, pos.x, pos.y - 130);
    world.createPlayer('c', true, 150, pos.x - 90, pos.y + 60);
    const t = addNeutral(world, pos.x, pos.y, 1);
    computeGravity(world);

    // The sources also pull on each other, but the target only feels the three of them.
    expect(t.gx).toBeCloseTo(a.gx + b.gx + c.gx, 6);
    expect(t.gy).toBeCloseTo(a.gy + b.gy + c.gy, 6);
  });

  it('gives the same result for any entity order (simultaneous update)', () => {
    const build = (reverse: boolean): number[] => {
      const world = testWorld();
      const specs: [number, number, number][] = [
        [CENTER, CENTER, 300],
        [CENTER + 140, CENTER + 20, 120],
        [CENTER - 60, CENTER + 170, 210],
        [CENTER + 30, CENTER - 110, 160],
      ];
      const list = reverse ? [...specs].reverse() : specs;
      for (const [x, y, m] of list) world.createPlayer(`p${m}`, true, m, x, y);
      for (let i = 0; i < 5; i++) world.step();
      return [...world.players].sort((p, q) => p.mass - q.mass).flatMap((p) => [p.x, p.y, p.vx, p.vy]);
    };
    const forward = build(false);
    const backward = build(true);
    forward.forEach((v, i) => expect(v).toBeCloseTo(backward[i], 6));
  });

  it('magnet doubles outgoing gravity but not incoming gravity', () => {
    const run = (magnet: boolean): { onTarget: number; onSource: number } => {
      const world = testWorld();
      const s = world.createPlayer('s', true, 200, CENTER, CENTER);
      if (magnet) s.magnetTimer = 5;
      const t = addNeutral(world, CENTER + 150, CENTER, 1);
      computeGravity(world);
      return { onTarget: Math.abs(t.gx), onSource: Math.abs(s.gx) };
    };
    const off = run(false);
    const on = run(true);
    expect(on.onTarget / off.onTarget).toBeCloseTo(2, 6);
    expect(on.onSource).toBeCloseTo(off.onSource, 9);
  });

  it('compression level raises outgoing gravity by 1.25 per level', () => {
    const cfg = testWorld().config;
    expect(gravityMultiplier(0, false, cfg)).toBe(1);
    expect(gravityMultiplier(1, false, cfg)).toBeCloseTo(1.25);
    expect(gravityMultiplier(3, false, cfg)).toBeCloseTo(1.25 ** 3);
    expect(gravityMultiplier(2, true, cfg)).toBeCloseTo(1.25 ** 2 * 2);
  });

  it('has no effect outside the range and fades smoothly toward the edge', () => {
    const cfg = testWorld().config;
    const range = gravityRange(100, 0, cfg);
    expect(rangeFalloff(range, range, cfg.gravity.edgeFadeFraction)).toBe(0);
    expect(rangeFalloff(range + 1, range, cfg.gravity.edgeFadeFraction)).toBe(0);
    expect(rangeFalloff(0, range, cfg.gravity.edgeFadeFraction)).toBe(1);
    let last = 1;
    for (let d = 0; d <= range; d += range / 50) {
      const f = rangeFalloff(d, range, cfg.gravity.edgeFadeFraction);
      expect(f).toBeLessThanOrEqual(last + 1e-12);
      last = f;
    }

    const world = testWorld();
    world.createPlayer('s', true, 100, CENTER, CENTER);
    const outside = addNeutral(world, CENTER + range + 5, CENTER, 1);
    computeGravity(world);
    expect(outside.gx).toBe(0);
  });

  it('uses the same range for physics and for the ring the renderer draws', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 5000, CENTER, CENTER);
    computeGravity(world);
    expect(p.gravityRange).toBe(gravityRange(5000, p.compressionLevel, world.config));
    expect(gravityRange(1600, 0, world.config)).toBeGreaterThan(gravityRange(100, 0, world.config));
  });

  it('limits gravity on a player so that boost can always escape', () => {
    const world = testWorld();
    world.createPlayer('giant', true, 200_000, CENTER, CENTER);
    const small = world.createPlayer('small', true, 400, CENTER + 120, CENTER);
    computeGravity(world);
    const pull = Math.hypot(small.gx, small.gy);
    expect(pull).toBeGreaterThan(small.thrustAccel); // trapped without boost
    expect(pull).toBeLessThanOrEqual(world.config.gravity.boostEscapeFraction * small.boostThrustAccel + 1e-6);
  });

  it('lets only a body that can absorb a player pull it harder than its own thrust', () => {
    const world = testWorld();
    // A peer of similar mass and a ring of heavy neutral objects: none of them can absorb p.
    world.createPlayer('peer', true, 120, CENTER, CENTER);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      addNeutral(world, CENTER + 50 + Math.cos(a) * 60, CENTER + Math.sin(a) * 60, 200);
    }
    const p = world.createPlayer('p', true, 100, CENTER + 50, CENTER);
    computeGravity(world);
    expect(Math.hypot(p.gx, p.gy)).toBeLessThanOrEqual(world.config.gravity.nonPredatorPullFactor * p.thrustAccel + 1e-6);
  });

  it('does not let fresh droplets and their owner pull each other', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 2000, CENTER, CENTER);
    const d = world.spawnDroplet(CENTER - 90, CENTER, 0, 0, 40, p.id, 1, 0);
    computeGravity(world);
    expect(p.gx).toBe(0);
    expect(d.gx).toBe(0);
  });
});
