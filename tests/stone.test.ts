import { describe, expect, it } from 'vitest';
import { Kind } from '../src/entities/Entity';
import { isNeutral } from '../src/entities/Particle';
import { playerMaxSpeed } from '../src/physics/MassModel';
import { populateStoneItems, stoneHitFraction } from '../src/systems/StoneSystem';
import { CENTER, testConfig, testWorld } from './helpers';

/** A world with one stone item at (x, y). */
function worldWithItem(x: number, y: number) {
  const world = testWorld((c) => {
    c.stone.itemCount = 1;
  });
  populateStoneItems(world);
  const item = world.stoneItems[0];
  item.x = x;
  item.y = y;
  return { world, item };
}

/**
 * A stone of mass `ms` hits a resting player of mass `mt` at `speed`.
 * Returns the broken share of the target.
 */
function hitPlayer(ms: number, mt: number, speed: number): number {
  const world = testWorld();
  const target = world.createPlayer('target', true, mt, CENTER, CENTER);
  const stone = world.createPlayer('stone', true, ms, 0, CENTER);
  stone.stoneTimer = 5;
  // Just touching, moving into the target.
  stone.setPosition(CENTER - target.radius - stone.radius + 2, CENTER);
  stone.vx = speed;
  world.step();
  return target.shatterMass > 0 ? 1 - target.mass / target.shatterMass : 0;
}

describe('stone mode', () => {
  it('starts when a player touches a stone item; the item comes back later at another place', () => {
    const { world, item } = worldWithItem(CENTER + 10, CENTER);
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    world.step();
    expect(p.stoneTimer).toBeGreaterThan(world.config.stone.duration - 0.1);
    expect(item.active).toBe(false);
    expect(world.drainEvents().some((e) => e.type === 'stone' && e.on && e.playerId === p.id)).toBe(true);

    const ticks = Math.ceil(world.config.stone.respawnDelay / world.dt) + 2;
    for (let i = 0; i < ticks; i++) world.step();
    expect(item.active).toBe(true);
    expect(item.serial).toBe(2);
  });

  it('ends after its time', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    p.stoneTimer = 0.5;
    for (let i = 0; i < 20; i++) world.step();
    expect(p.stoneTimer).toBe(0);
    expect(world.drainEvents().some((e) => e.type === 'stone' && !e.on && e.playerId === p.id)).toBe(true);
  });

  it('makes the player faster', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, 1000, CENTER);
    p.stoneTimer = 10;
    p.command.moveX = 1;
    for (let i = 0; i < 120; i++) world.step();
    const expected = playerMaxSpeed(300, world.config) * world.config.stone.speedMultiplier;
    expect(p.vx / expected).toBeGreaterThan(0.95);
    expect(p.vx / expected).toBeLessThan(1.05);
  });

  it('cannot be absorbed', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 5000, CENTER, CENTER);
    const stone = world.createPlayer('stone', true, 200, CENTER + 5, CENTER);
    stone.stoneTimer = 5;
    for (let i = 0; i < 10; i++) world.step();
    expect(stone.alive).toBe(true);
    expect(big.alive).toBe(true);
  });

  it('does not shatter when it absorbs a player', () => {
    const world = testWorld();
    const stone = world.createPlayer('stone', true, 1000, CENTER, CENTER);
    stone.stoneTimer = 5;
    const prey = world.createPlayer('prey', true, 600, CENTER + 3, CENTER);
    prey.vx = -900;
    world.step();
    expect(prey.alive).toBe(false);
    expect(stone.mass).toBeCloseTo(1600, 6);
    expect(stone.regroupTimer).toBe(0);
  });

  it('breaks a heavier player; a faster hit breaks more', () => {
    const slow = hitPlayer(400, 1200, 500);
    const fast = hitPlayer(400, 1200, 1400);
    expect(slow).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(slow);
    expect(fast).toBeLessThanOrEqual(testConfig().shatter.maxFraction + 1e-9);
  });

  it('breaks a much heavier player less at the same speed', () => {
    const near = hitPlayer(400, 800, 1100);
    const far = hitPlayer(400, 8000, 1100);
    expect(far).toBeGreaterThan(0);
    expect(far).toBeLessThan(near);
    // Same law as the formula.
    expect(stoneHitFraction(400, 8000, 1100, testConfig())).toBeLessThan(stoneHitFraction(400, 800, 1100, testConfig()));
  });

  it('breaks nothing in a slow touch', () => {
    expect(hitPlayer(400, 1200, 60)).toBe(0);
  });

  it('protects a broken player for a moment and does not break it again while it regroups', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 900, CENTER, CENTER);
    const stone = world.createPlayer('stone', true, 800, 0, CENTER);
    stone.stoneTimer = 5;
    stone.setPosition(CENTER - target.radius - stone.radius + 2, CENTER);
    stone.vx = 1400;
    world.step();
    expect(target.regroupTimer).toBeGreaterThan(0);
    expect(world.drainEvents().filter((e) => e.type === 'smash').length).toBe(1);
    const core = target.mass;
    // The core is light now, but the stone cannot absorb it at once.
    expect(stone.mass).toBeGreaterThanOrEqual(core * world.config.absorption.ratio);
    expect(target.absorbProtected).toBe(true);
    stone.setPosition(target.x - 5, target.y);
    stone.vx = 1400;
    world.step();
    expect(target.alive).toBe(true);
    // No second break while it regroups.
    const hits = world.drainEvents().filter((e) => e.type === 'smash');
    expect(hits.length).toBe(0);
  });

  it('breaks a heavy neutral object into food and keeps the total mass', () => {
    const world = testWorld();
    const rock = world.spawnNeutral(CENTER, CENTER, 3);
    world.flush();
    const stone = world.createPlayer('stone', true, 100, 0, CENTER);
    stone.stoneTimer = 5;
    stone.setPosition(CENTER - rock.radius - stone.radius + 2, CENTER);
    stone.vx = 1100;
    const total = world.totalMass();
    const rockMass = rock.mass;
    world.step();
    const smash = world.drainEvents().find((e) => e.type === 'smash');
    expect(smash && smash.type === 'smash' && smash.targetKind === Kind.Neutral).toBe(true);
    const lost = rockMass - (rock.alive ? rock.mass : 0);
    expect(lost).toBeGreaterThan(0);
    const food = world.entities.filter((e) => isNeutral(e) && e.typeIndex === -1);
    expect(food.length).toBeGreaterThanOrEqual(2);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('does not break a heavy neutral object without stone mode', () => {
    const world = testWorld();
    const rock = world.spawnNeutral(CENTER, CENTER, 3);
    world.flush();
    const p = world.createPlayer('p', true, 100, 0, CENTER);
    p.setPosition(CENTER - rock.radius - p.radius + 2, CENTER);
    p.vx = 1100;
    world.step();
    expect(rock.alive).toBe(true);
    expect(rock.mass).toBe(world.config.neutrals.types[3].mass);
  });
});
