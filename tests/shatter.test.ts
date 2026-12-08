import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import type { GameConfig } from '../src/core/GameConfig';
import type { World } from '../src/core/World';
import { Kind } from '../src/entities/Entity';
import { FRAGMENT_TYPE, type Neutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { shatterFraction } from '../src/systems/ShatterSystem';
import { CENTER, testWorld } from './helpers';

type ShatterEvent = Extract<GameEvent, { type: 'shatter' }>;

function fragmentsOf(world: World, owner: Player): Neutral[] {
  return world.entities.filter(
    (e): e is Neutral => e.kind === Kind.Neutral && (e as Neutral).typeIndex === FRAGMENT_TYPE && e.ownerId === owner.id,
  );
}

/** The shatter rule is off in the game (GameConfig); these tests turn it on, with whole absorption (no bites). */
const shatterOn = (c: GameConfig): void => {
  c.shatter.enabled = true;
  c.absorption.biteShare = 0;
};

/** A 1000-mass player absorbs a 300-mass player that rams it at `speed`. */
function ram(speed: number, edit?: (cfg: GameConfig) => void) {
  const world = testWorld((c) => {
    shatterOn(c);
    edit?.(c);
  });
  const big = world.createPlayer('big', true, 1000, CENTER, CENTER);
  const small = world.createPlayer('small', true, 300, CENTER + 3, CENTER);
  small.vx = -speed;
  world.drainEvents();
  const total = world.totalMass();
  world.step();
  const events = world.drainEvents();
  const shatter = events.find((e): e is ShatterEvent => e.type === 'shatter');
  return { world, big, small, total, events, shatter };
}

describe('shatter fraction', () => {
  it('grows with the closing speed and with the prey mass, and has a limit', () => {
    const cfg = testWorld(shatterOn).config;
    expect(shatterFraction(1000, 300, 0, cfg)).toBe(0);
    const slow = shatterFraction(1000, 300, 100, cfg);
    const fast = shatterFraction(1000, 300, 300, cfg); // both below the limit
    expect(fast).toBeGreaterThan(slow);
    expect(fast / slow).toBeCloseTo(9, 6); // energy goes with speed squared
    expect(shatterFraction(1000, 700, 400, cfg)).toBeGreaterThan(shatterFraction(1000, 100, 400, cfg));
    expect(shatterFraction(1000, 700, 100_000, cfg)).toBe(cfg.shatter.maxFraction);
  });

  it('matches the formula 0.5 * Q / Q*', () => {
    const cfg = testWorld(shatterOn).config;
    const ma = 2000;
    const mb = 500;
    const v = 350;
    const mu = (ma * mb) / (ma + mb);
    const q = (0.5 * mu * v * v) / (ma + mb);
    expect(shatterFraction(ma, mb, v, cfg)).toBeCloseTo((0.5 * q) / cfg.shatter.criticalSpecificEnergy, 12);
  });
});

describe('shatter and regroup', () => {
  it('breaks the absorber into pieces after a fast hit and keeps the total mass', () => {
    const { world, big, small, total, shatter } = ram(700);
    expect(small.alive).toBe(false);
    expect(shatter).toBeDefined();
    if (!shatter) return;
    const cfg = world.config;
    expect(shatter.fraction).toBeCloseTo(shatterFraction(1000, 300, shatter.impactSpeed, cfg), 9);
    expect(big.mass).toBeCloseTo(1300 * (1 - shatter.fraction), 6);
    expect(big.regroupTimer).toBeCloseTo(cfg.shatter.regroupTime, 9);
    const pieces = fragmentsOf(world, big);
    expect(pieces.length).toBeGreaterThanOrEqual(cfg.shatter.minPieces - 1);
    // A few big pieces and some small ones that a new player can absorb.
    const masses = pieces.map((p) => p.mass).sort((a, b) => b - a);
    expect(masses[0]).toBeGreaterThan(masses[masses.length - 1] * 3);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('does not shatter on a gentle bite of a small player', () => {
    const world = testWorld(shatterOn);
    const big = world.createPlayer('big', true, 5000, CENTER, CENTER);
    world.createPlayer('small', true, 100, CENTER + 2, CENTER);
    world.step();
    expect(world.drainEvents().some((e) => e.type === 'shatter')).toBe(false);
    expect(big.mass).toBeCloseTo(5100, 6);
    expect(big.regroupTimer).toBe(0);
  });

  it('brings every piece back when nobody takes them', () => {
    const { world, big, total } = ram(700, (c) => {
      c.shatter.sprayFraction = 0;
      c.shatter.minPieceMass = 0;
    });
    expect(world.ownedFragments).toBeGreaterThan(0);
    const ticks = Math.ceil(world.config.shatter.regroupTime * world.config.simulation.tickRate) + 2;
    let regroup: Extract<GameEvent, { type: 'regroup' }> | undefined;
    for (let i = 0; i < ticks; i++) {
      world.step();
      regroup ??= world.drainEvents().find((e): e is Extract<GameEvent, { type: 'regroup' }> => e.type === 'regroup');
    }
    expect(world.ownedFragments).toBe(0);
    expect(fragmentsOf(world, big)).toHaveLength(0);
    expect(big.mass).toBeCloseTo(total, 6);
    expect(big.regroupTimer).toBe(0);
    expect(regroup?.lost).toBeCloseTo(0, 6);
  });

  it('lets another player steal a piece; the owner loses that mass', () => {
    const { world, big, total } = ram(700, (c) => {
      c.shatter.sprayFraction = 0;
      c.shatter.minPieceMass = 0;
    });
    world.flush();
    const piece = fragmentsOf(world, big).sort((a, b) => b.mass - a.mass)[0];
    const thief = world.createPlayer('thief', true, Math.max(100, piece.mass * 1.5), piece.x, piece.y);
    const thiefStart = thief.mass;
    world.step();
    expect(piece.alive).toBe(false);
    expect(thief.mass).toBeGreaterThanOrEqual(thiefStart + piece.mass - 1e-6);
    // The thief runs away, so the owner cannot absorb it after the regroup.
    thief.setPosition(CENTER + 3000, CENTER);
    for (let i = 0; i < 120; i++) world.step();
    expect(thief.alive).toBe(true);
    expect(big.mass).toBeLessThanOrEqual(total - piece.mass + 1e-6);
    expect(world.totalMass()).toBeCloseTo(total + thiefStart, 6);
  });

  it('cannot absorb players while it regroups', () => {
    const world = testWorld(shatterOn);
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    big.regroupTimer = 2;
    const small = world.createPlayer('small', true, 100, CENTER + 2, CENTER);
    world.step();
    expect(small.alive).toBe(true);
  });

  it('turns the pieces into free food when the owner dies', () => {
    const { world, big } = ram(700);
    world.flush();
    const pieces = fragmentsOf(world, big);
    expect(pieces.length).toBeGreaterThan(0);
    world.removePlayer(big);
    world.step();
    expect(world.ownedFragments).toBe(0);
    for (const p of pieces) if (p.alive) expect(p.ownerId).toBe(-1);
  });
});
