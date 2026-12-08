import { describe, expect, it } from 'vitest';
import type { World } from '../src/core/World';
import type { Entity } from '../src/entities/Entity';
import { accumulateGravity, prepareGravity } from '../src/physics/GravitySystem';
import {
  gravityMultiplier,
  gravityRange,
  playerRadius,
  predatorPullLimit,
  predatorPullRatioShare,
  rangeFalloff,
} from '../src/physics/MassModel';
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

  it('compression level raises outgoing gravity by 1.25 per level', () => {
    const cfg = testWorld().config;
    expect(gravityMultiplier(0, cfg)).toBe(1);
    expect(gravityMultiplier(1, cfg)).toBeCloseTo(1.25);
    expect(gravityMultiplier(3, cfg)).toBeCloseTo(1.25 ** 3);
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

  it('lets boost escape a giant even at contact', () => {
    const world = testWorld();
    const giant = world.createPlayer('giant', true, 200_000, CENTER, CENTER);
    const small = world.createPlayer('small', true, 400, CENTER + giant.radius + 30, CENTER);
    computeGravity(world);
    const pull = Math.hypot(small.gx, small.gy);
    expect(pull).toBeGreaterThan(small.thrustAccel); // trapped without boost
    expect(pull).toBeLessThan(small.boostThrustAccel); // boost still gets out
    expect(pull).toBeLessThanOrEqual(world.config.gravity.predatorPullAtContact * small.boostThrustAccel + 1e-6);
  });

  it('lets a boosting player feel only a share of the pull', () => {
    const pullOn = (boosting: boolean): number => {
      const world = testWorld();
      const giant = world.createPlayer('giant', true, 200_000, CENTER, CENTER);
      const small = world.createPlayer('small', true, 400, CENTER + giant.radius + 30, CENTER);
      small.boosting = boosting;
      computeGravity(world);
      return Math.hypot(small.gx, small.gy);
    };
    const g = testWorld().config.gravity;
    expect(pullOn(true)).toBeCloseTo(pullOn(false) * g.boostGravityScale, 6);
  });

  it('lets boost break free from a giant at once, without fire', () => {
    /** Distance from the giant after the player boosts straight away from it. */
    const escape = (scale: number, seconds: number): number => {
      const world = testWorld((cfg) => {
        cfg.fire.enabled = false;
        cfg.gravity.boostGravityScale = scale;
        // Whole absorption: a caught player dies (no bite that throws it out).
        cfg.absorption.biteShare = 0;
      });
      const giant = world.createPlayer('giant', true, 50_000, CENTER, CENTER);
      const small = world.createPlayer('small', true, 1000, CENTER + giant.radius + 40, CENTER);
      small.spawnProtection = 0;
      const range = gravityRange(giant.mass, giant.compressionLevel, world.config);
      for (let i = 0; i < seconds * world.config.simulation.tickRate && small.alive; i++) {
        small.command.moveX = 1;
        small.command.moveY = 0;
        small.command.boost = true;
        world.step();
      }
      // Share of the giant's range the player put behind it.
      return small.alive ? Math.hypot(small.x - giant.x, small.y - giant.y) / range : 0;
    };
    const scale = testWorld().config.gravity.boostGravityScale;
    // With the boost help the player is a third of the way out in 1.5 s and leaves the range in 3.5 s.
    expect(escape(scale, 1.5)).toBeGreaterThan(0.3);
    expect(escape(scale, 3.5)).toBeGreaterThan(1);
    // Without it the giant drags the boosting player in and absorbs it (the reason for the rule).
    expect(escape(1, 1.5)).toBe(0);
  });

  it('makes a predator pull weaker with every unit of distance, so far out you escape without boost', () => {
    const pullAt = (fraction: number): { pull: number; thrust: number } => {
      const world = testWorld();
      const giant = world.createPlayer('giant', true, 50_000, CENTER, CENTER);
      const range = gravityRange(giant.mass, giant.compressionLevel, world.config);
      const contact = giant.radius + playerRadius(400, 1, world.config);
      const d = contact + (range - contact) * fraction;
      const small = world.createPlayer('small', true, 400, CENTER + d, CENTER);
      computeGravity(world);
      return { pull: Math.hypot(small.gx, small.gy), thrust: small.thrustAccel };
    };
    const samples = [0.02, 0.25, 0.5, 0.75, 0.95].map(pullAt);
    for (let i = 1; i < samples.length; i++) expect(samples[i].pull).toBeLessThan(samples[i - 1].pull);
    expect(samples[0].pull).toBeGreaterThan(samples[0].thrust); // close: boost needed
    expect(samples[3].pull).toBeLessThan(samples[3].thrust); // last quarter: normal thrust is enough
  });

  it('computes the predator pull limit from contact to the edge of the range', () => {
    const cfg = testWorld().config;
    expect(predatorPullLimit(50, 50, 500, 1000, cfg)).toBeCloseTo(cfg.gravity.predatorPullAtContact * 1000, 9);
    expect(predatorPullLimit(10, 50, 500, 1000, cfg)).toBeCloseTo(cfg.gravity.predatorPullAtContact * 1000, 9);
    expect(predatorPullLimit(500, 50, 500, 1000, cfg)).toBe(0);
    expect(predatorPullLimit(275, 50, 500, 1000, cfg)).toBeCloseTo(cfg.gravity.predatorPullAtContact * 0.5 ** cfg.gravity.predatorPullExponent * 1000, 9);
  });

  it('does not let a shattered player trap others while it regroups', () => {
    const world = testWorld();
    const giant = world.createPlayer('giant', true, 50_000, CENTER, CENTER);
    giant.regroupTimer = 2;
    const small = world.createPlayer('small', true, 400, CENTER + giant.radius + 40, CENTER);
    computeGravity(world);
    expect(Math.hypot(small.gx, small.gy)).toBeLessThanOrEqual(world.config.gravity.nonPredatorPullFactor * small.thrustAccel + 1e-6);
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

  it('gives a predator only a little heavier than its prey a shallow well', () => {
    const cfg = testWorld().config;
    const g = cfg.gravity;
    const low = cfg.absorption.ratio;
    expect(predatorPullRatioShare(low * 100, 100, cfg)).toBeCloseTo(g.predatorPullMinShare, 9);
    expect(predatorPullRatioShare(g.predatorPullFullRatio * 100, 100, cfg)).toBeCloseTo(1, 9);
    expect(predatorPullRatioShare(50 * 100, 100, cfg)).toBe(1);
    const mid = predatorPullRatioShare(((low + g.predatorPullFullRatio) / 2) * 100, 100, cfg);
    expect(mid).toBeCloseTo((g.predatorPullMinShare + 1) / 2, 9);
    // Off: always the full limit.
    g.predatorPullFullRatio = 0;
    expect(predatorPullRatioShare(low * 100, 100, cfg)).toBe(1);
  });
});
