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

  it('every player catches fire after the same boost time, whatever its mass, and keeps the flame while it holds boost', () => {
    const world = testWorld();
    const f = world.config.fire;
    const ticks: number[] = [];
    for (const [i, mass] of [150, 1500, 5000, 20000].entries()) {
      const p = world.createPlayer(`p${i}`, true, mass, 600 + i * 1800, CENTER);
      p.command.boost = true;
      p.command.moveY = 1;
      let n = 0;
      while (!p.blazing && n < 100) {
        world.step();
        n++;
      }
      ticks.push(n);
    }
    const expected = Math.ceil(f.boostIgniteTime / world.dt - 1e-6);
    expect(ticks).toEqual([expected, expected, expected, expected]);
    // The heaviest one turns in a circle, slower than igniteSpeed: boost keeps the flame.
    const p = world.players[world.players.length - 1];
    for (let i = 0; i < Math.round(5 / world.dt); i++) {
      const a = (i * world.dt * Math.PI * 2) / 2.5;
      p.command.moveX = Math.cos(a);
      p.command.moveY = Math.sin(a);
      world.step();
      expect(p.blazing).toBe(true);
    }
    expect(Math.hypot(p.vx, p.vy)).toBeLessThan(f.igniteSpeed);
    // It lets go: the flame burns down.
    p.command.boost = false;
    for (let i = 0; i < Math.round((f.burnOutTime + 0.5) / world.dt); i++) world.step();
    expect(p.blazing).toBe(false);
  });

  it('with the speed rule only, a heavy player is too slow to catch fire with boost', () => {
    const world = testWorld((c) => (c.fire.boostIgniteTime = 0));
    const p = world.createPlayer('p', true, 5000, 500, CENTER);
    boostRight(world, p, 4);
    expect(p.blazing).toBe(false);
  });

  it('with the speed rule only, a heavy player catches fire when it boosts out of a trap, and nobody traps the biggest one', () => {
    const world = testWorld((c) => (c.fire.boostIgniteTime = 0));
    const f = world.config.fire;
    // 5000 mass: too slow for fire with boost alone (see above), but a 100k giant traps it.
    const giant = world.createPlayer('giant', true, 100_000, CENTER, CENTER);
    const p = world.createPlayer('p', true, 5000, CENTER + giant.radius + 60, CENTER);
    p.spawnProtection = 0;
    const ticks = Math.ceil(f.wellHeatTime / world.dt) + 2;
    for (let i = 0; i < ticks; i++) {
      p.command.moveX = 1;
      p.command.boost = true;
      world.step();
    }
    expect(Math.hypot(p.vx, p.vy)).toBeLessThan(f.igniteSpeed);
    expect(p.blazing).toBe(true);
    // The giant boosts too, but nobody can absorb it: no trap, no fire.
    giant.command.moveX = -1;
    giant.command.boost = true;
    for (let i = 0; i < ticks; i++) world.step();
    expect(giant.trapped).toBe(false);
    expect(giant.blazing).toBe(false);
  });

  it('with the speed rule only, does not heat up a boosting player that is only inside the edge of a well', () => {
    const world = testWorld((c) => (c.fire.boostIgniteTime = 0));
    const giant = world.createPlayer('giant', true, 100_000, CENTER, CENTER);
    world.step();
    // Near the edge of the range the pull is weaker than the thrust: not trapped.
    const p = world.createPlayer('p', true, 5000, CENTER + giant.gravityRange * 0.9, CENTER);
    for (let i = 0; i < Math.ceil(world.config.fire.wellHeatTime / world.dt) + 2; i++) {
      p.command.moveX = 1;
      p.command.boost = true;
      world.step();
    }
    expect(p.trapped).toBe(false);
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

  it('hits a player it cannot absorb: a share breaks off at once, then it burns; the total mass stays', () => {
    const world = testWorld();
    const f = world.config.fire;
    const target = world.createPlayer('target', true, 2000, CENTER, CENTER);
    const p = blazing(world, 300, 0, CENTER);
    p.setPosition(CENTER - target.radius - p.radius + 1, CENTER);
    const total = world.totalMass();
    world.step();
    const events = world.drainEvents();
    const burn = events.find((e) => e.type === 'burn');
    expect(burn && burn.type === 'burn' && burn.playerId === p.id && burn.targetId === target.id).toBe(true);
    expect(target.burning).toBe(true);
    const crash = events.find((e) => e.type === 'crash');
    expect(crash && crash.type === 'crash' && !crash.killed && crash.dust === 0).toBe(true);
    // The crash share broke off as pieces in the target's color (plus the first tick of the burn).
    expect(target.mass).toBeLessThan(2000 * (1 - f.crashShare) + 1e-6);
    expect(target.mass).toBeGreaterThan(2000 * (1 - f.crashShare) * 0.99);
    const pieces = world.entities.filter((e) => isNeutral(e) && e.ownerId === target.id && e.color === target.color);
    expect(pieces.length).toBe(Math.round((2000 * f.crashShare) / f.crashPieceMass));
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
    const embers = world.entities.filter((e) => isNeutral(e) && e.ownerId === target.id && e.color === f.emberColor);
    expect(embers.length).toBeGreaterThan(5);
    for (const e of embers) expect(e.mass).toBeGreaterThanOrEqual(f.dustMass);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('a small burning player releases no embers: they burn away and the mass goes back to the arena', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 600, CENTER, CENTER);
    const total = world.totalMass();
    target.burnTimer = 2;
    for (let i = 0; i < Math.round(1 / world.dt); i++) world.step();
    expect(target.mass).toBeLessThan(600);
    expect(world.entities.some((e) => isNeutral(e) && e.ownerId === target.id)).toBe(false);
    expect(world.arenaMassPool).toBeGreaterThan(0);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('is not pulled by gravity while it blazes', () => {
    const world = testWorld();
    world.createPlayer('giant', true, 5000, CENTER, CENTER);
    const p = blazing(world, 200, CENTER + 600, CENTER);
    const cold = world.createPlayer('cold', true, 200, CENTER, CENTER + 600);
    p.vx = 0;
    world.step();
    expect(p.gx).toBe(0);
    expect(p.gy).toBe(0);
    expect(Math.hypot(cold.gx, cold.gy)).toBeGreaterThan(0);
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

  it('crashes a lighter player into pieces instead of absorbing it', () => {
    const world = testWorld();
    const f = world.config.fire;
    const fire = blazing(world, 1000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 300, CENTER + fire.radius + 100, CENTER);
    prey.setPosition(CENTER + fire.radius + prey.radius, CENTER);
    const total = world.totalMass();
    world.step();
    const events = world.drainEvents();
    expect(prey.alive).toBe(false);
    // Nothing was absorbed: the mass is in the pieces.
    expect(fire.mass).toBeCloseTo(1000, 6);
    const kill = events.find((e) => e.type === 'playerKilled');
    expect(kill && kill.type === 'playerKilled' && kill.cause === 'crashed' && kill.killerId === fire.id).toBe(true);
    expect(events.some((e) => e.type === 'burn')).toBe(false);
    const pieces = world.entities.filter((e) => isNeutral(e) && e.ownerId === prey.id);
    expect(pieces.length).toBe(Math.max(f.crashMinPieces, Math.round(300 / f.crashPieceMass)));
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('a tiny crashed player burns away: no pieces stay, the mass goes back to the arena', () => {
    const world = testWorld();
    const fire = blazing(world, 400, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 110, CENTER, CENTER);
    prey.setPosition(CENTER + fire.radius + prey.radius, CENTER);
    const total = world.totalMass();
    world.step();
    expect(prey.alive).toBe(false);
    const crash = world.drainEvents().find((e) => e.type === 'crash');
    expect(crash && crash.type === 'crash' && crash.killed && crash.dust).toBeCloseTo(110, 6);
    expect(world.entities.some((e) => isNeutral(e) && e.ownerId === prey.id)).toBe(false);
    expect(world.totalMass()).toBeCloseTo(total, 6);
  });

  it('does not crash a player that pushed (repulse protection)', () => {
    const world = testWorld();
    const fire = blazing(world, 1000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 300, CENTER, CENTER);
    prey.setPosition(CENTER + fire.radius + prey.radius, CENTER);
    prey.repulseProtection = 1;
    world.step();
    expect(prey.alive).toBe(true);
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
