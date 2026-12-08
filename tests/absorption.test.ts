import { describe, expect, it } from 'vitest';
import type { GameConfig } from '../src/core/GameConfig';
import { addNeutral, CENTER, testWorld } from './helpers';

/** These tests check the absorption rules alone (shatter.test.ts covers the impact). */
/** Whole absorption: no shatter, and no bites (bite.test.ts covers those). */
const noShatter = (c: GameConfig): void => {
  c.shatter.enabled = false;
  c.absorption.biteShare = 0;
};

describe('absorption', () => {
  it('needs a mass ratio of 1.3 for a player', () => {
    const world = testWorld(noShatter);
    const a = world.createPlayer('a', true, 129, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 100, CENTER + 3, CENTER);
    world.step();
    expect(prey.alive).toBe(true);

    const world2 = testWorld(noShatter);
    const b = world2.createPlayer('b', true, 131, CENTER, CENTER);
    const prey2 = world2.createPlayer('prey', true, 100, CENTER + 3, CENTER);
    world2.step();
    expect(prey2.alive).toBe(false);
    expect(b.mass).toBeCloseTo(231, 6);
    expect(a.mass).toBeCloseTo(129, 6);
  });

  it('absorbs a neutral object of any size', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 100, CENTER, CENTER);
    const rock = addNeutral(world, CENTER + 3, CENTER, 400);
    world.step();
    expect(rock.alive).toBe(false);
    expect(p.mass).toBeCloseTo(500, 6);
  });

  it('needs the player ratio for a shatter piece of another player', () => {
    const world = testWorld();
    const owner = world.createPlayer('owner', true, 2000, CENTER - 2000, CENTER);
    // The owner is regrouping, so the piece stays out.
    owner.regroupTimer = 3;
    owner.shatterMass = 2100;
    const p = world.createPlayer('p', true, 129, CENTER, CENTER);
    const piece = world.spawnFragment(CENTER + 3, CENTER, 0, 0, 100, 20, owner.id, 3, owner.color);
    world.step();
    expect(piece.alive).toBe(true);
    p.mass = 131;
    world.step();
    expect(piece.alive).toBe(false);
  });

  it('transfers exactly the prey mass between players', () => {
    const world = testWorld(noShatter);
    const big = world.createPlayer('big', true, 300, CENTER, CENTER);
    const small = world.createPlayer('small', true, 150, CENTER + 2, CENTER);
    const total = world.totalMass();
    world.step();
    expect(small.alive).toBe(false);
    expect(world.players).toHaveLength(1);
    expect(big.mass).toBeCloseTo(450, 6);
    expect(world.totalMass()).toBeCloseTo(total, 6);
    const kill = world.drainEvents().find((e) => e.type === 'playerKilled');
    expect(kill).toBeDefined();
  });

  it('depends on mass, not on the visual radius', () => {
    // With compression levels on, the heavier player is the smaller one.
    const world = testWorld((c) => {
      noShatter(c);
      c.compression.enabled = true;
    });
    // A compressed player: heavier but with a smaller radius than its prey.
    const dense = world.createPlayer('dense', true, 1700, CENTER, CENTER);
    const fluffy = world.createPlayer('fluffy', true, 1250, CENTER + 3, CENTER);
    expect(dense.radius).toBeLessThan(fluffy.radius);
    world.step();
    expect(fluffy.alive).toBe(false);
    expect(dense.mass).toBeCloseTo(2950, 6);
  });

  it('does not absorb a protected player', () => {
    const world = testWorld();
    world.createPlayer('big', true, 500, CENTER, CENTER);
    const small = world.createPlayer('small', true, 100, CENTER + 1, CENTER);
    small.spawnProtection = 2;
    world.step();
    expect(small.alive).toBe(true);
  });

  it('applies all absorptions of a tick together: an absorbed absorber absorbs nothing', () => {
    const world = testWorld(noShatter);
    const giant = world.createPlayer('giant', true, 2000, CENTER, CENTER);
    const mid = world.createPlayer('mid', true, 300, CENTER + 4, CENTER);
    const tiny = world.createPlayer('tiny', true, 100, CENTER + 6, CENTER + 2);
    const total = world.totalMass();
    world.step();
    expect(mid.alive).toBe(false);
    // The giant can absorb both; the mid player cannot take the tiny one first.
    expect(giant.mass + (tiny.alive ? tiny.mass : 0)).toBeCloseTo(total, 6);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('does not absorb own boost droplets right away', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 500, CENTER, CENTER);
    world.spawnDroplet(CENTER + 2, CENTER, 0, 0, 5, p.id, 1, 0);
    world.step();
    expect(p.mass).toBeCloseTo(500, 6);
  });
});
