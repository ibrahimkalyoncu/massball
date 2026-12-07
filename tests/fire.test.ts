import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import type { World } from '../src/core/World';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { CENTER, testWorld } from './helpers';

/** Boosts `p` to the right for `seconds` and returns the events. */
function boostRight(world: World, p: Player, seconds: number): GameEvent[] {
  p.command.moveX = 1;
  p.command.boost = true;
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.round(seconds / world.dt); i++) {
    world.step();
    events.push(...world.drainEvents());
  }
  return events;
}

/** A player that blazes now (hot and fast). */
function blazing(world: World, mass: number, x: number, y: number): Player {
  const p = world.createPlayer('fire', true, mass, x, y);
  p.heat = 1;
  p.blazing = true;
  return p;
}

describe('fire mode', () => {
  it('a light player catches fire when it boosts, and the flame burns on for a while after it slows down', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, 500, CENTER);
    const events = boostRight(world, p, 1.5);
    expect(p.blazing).toBe(true);
    expect(events.some((e) => e.type === 'fire' && e.on && e.playerId === p.id)).toBe(true);

    p.command.boost = false;
    p.command.moveX = 0;
    const later: GameEvent[] = [];
    const run = (seconds: number): void => {
      for (let i = 0; i < Math.round(seconds / world.dt); i++) {
        world.step();
        later.push(...world.drainEvents());
      }
    };
    const burnOut = world.config.fire.burnOutTime;
    run(burnOut * 0.6);
    // Slow already, but still on fire.
    expect(Math.hypot(p.vx, p.vy)).toBeLessThan(world.config.fire.igniteSpeed);
    expect(p.blazing).toBe(true);
    run(burnOut * 0.4 + 1.5);
    expect(p.blazing).toBe(false);
    expect(p.heat).toBe(0);
    expect(later.some((e) => e.type === 'fire' && !e.on && e.playerId === p.id)).toBe(true);
  });

  it('loses heat fast when it slows down before it catches fire', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, 500, CENTER);
    p.heat = 0.9;
    for (let i = 0; i < Math.round((world.config.fire.coolDownTime + 0.1) / world.dt); i++) world.step();
    expect(p.blazing).toBe(false);
    expect(p.heat).toBe(0);
  });

  it('a heavy player is too slow to catch fire with boost alone', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 5000, 500, CENTER);
    boostRight(world, p, 4);
    expect(p.blazing).toBe(false);
  });

  it('heats up more slowly when it is only just faster than the ignite speed', () => {
    const world = testWorld();
    const f = world.config.fire;
    const slow = world.createPlayer('slow', true, 300, 1000, 1000);
    const fast = world.createPlayer('fast', true, 300, 1000, 3000);
    slow.vx = f.igniteSpeed + 10;
    fast.vx = f.igniteSpeed + f.heatSpread * 2;
    world.config.movement.playerMaxSpeed = 5000;
    // Keep the speeds: no drag for one tick does not matter, compare one step of heat.
    world.step();
    expect(fast.heat).toBeGreaterThan(slow.heat * 3);
  });

  it('nobody can absorb a blazing player', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 5000, CENTER, CENTER);
    const p = blazing(world, 200, CENTER + 5, CENTER);
    // Keep it hot: a fast player stays on fire.
    p.vx = 2000;
    world.step();
    expect(p.alive).toBe(true);
    expect(big.alive).toBe(true);
  });

  it('sets a player it cannot absorb on fire; the burning player loses mass as embers and the total mass stays', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 2000, CENTER, CENTER);
    const p = blazing(world, 300, 0, CENTER);
    p.setPosition(CENTER - target.radius - p.radius + 1, CENTER);
    const total = world.totalMass();
    world.step();
    const burn = world.drainEvents().find((e) => e.type === 'burn');
    expect(burn && burn.type === 'burn' && burn.playerId === p.id && burn.targetId === target.id).toBe(true);
    expect(target.burning).toBe(true);
    // The attacker leaves (cold, it would be food for the target).
    p.setPosition(CENTER - 3000, CENTER);
    p.vx = 0;

    const start = target.mass;
    const burnTicks = Math.ceil(world.config.fire.burnTime / world.dt) + 2;
    for (let i = 0; i < burnTicks; i++) world.step();
    expect(target.burning).toBe(false);
    const lost = start - target.mass;
    // About burnRate per second over the burn time (it shrinks while it burns).
    const expected = start * (1 - Math.exp(-world.config.fire.burnRate * world.config.fire.burnTime));
    expect(lost).toBeGreaterThan(expected * 0.85);
    expect(lost).toBeLessThan(expected * 1.15);
    const embers = world.entities.filter((e) => isNeutral(e) && e.ownerId === target.id);
    expect(embers.length).toBeGreaterThan(5);
    for (const e of embers) expect(e.color).toBe(world.config.fire.emberColor);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('the burning player cannot take its embers back at once, but others can eat them', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 2000, CENTER, CENTER);
    target.burnTimer = 1;
    for (let i = 0; i < 10; i++) world.step();
    const ember = world.entities.find((e) => isNeutral(e) && e.ownerId === target.id);
    expect(ember).toBeDefined();
    if (!ember) return;
    expect(ember.ownerImmune).toBeGreaterThan(world.config.fire.emberImmune - 1);
    // The owner sits on it: no absorb. A small stranger eats it.
    ember.vx = 0;
    ember.vy = 0;
    ember.setPosition(target.x, target.y);
    world.step();
    expect(ember.alive).toBe(true);
    const eater = world.createPlayer('eater', true, 100, 6000, 6000);
    ember.setPosition(eater.x, eater.y);
    world.step();
    expect(ember.alive).toBe(false);
  });

  it('does not set a burning player on fire again until its burn protection ends', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 2000, CENTER, CENTER);
    target.burnImmune = 2;
    const p = blazing(world, 300, 0, CENTER);
    p.setPosition(CENTER - target.radius - p.radius + 1, CENTER);
    world.step();
    expect(target.burning).toBe(false);
    expect(world.drainEvents().some((e) => e.type === 'burn')).toBe(false);
  });

  it('absorbs a lighter player instead of burning it', () => {
    const world = testWorld();
    blazing(world, 1000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 300, CENTER + 3, CENTER);
    world.step();
    expect(prey.alive).toBe(false);
    expect(world.drainEvents().some((e) => e.type === 'burn')).toBe(false);
  });

  it('does nothing when fire mode is off', () => {
    const world = testWorld((c) => {
      c.fire.enabled = false;
    });
    const p = world.createPlayer('p', true, 300, 500, CENTER);
    boostRight(world, p, 1.5);
    expect(p.heat).toBe(0);
    expect(p.blazing).toBe(false);
  });
});
