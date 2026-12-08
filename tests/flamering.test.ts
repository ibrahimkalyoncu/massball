import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import type { World } from '../src/core/World';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { explodeFlameRing, findLoop, insidePolygon, polygonArea } from '../src/systems/FlameRingSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

type FlameRingEvent = Extract<GameEvent, { type: 'flameRing' }>;

/** Boosts `p` to the right until it blazes. */
function igniteByBoost(world: World, p: Player): void {
  p.command.moveX = 1;
  p.command.moveY = 0;
  p.command.boost = true;
  for (let i = 0; i < Math.round(1.5 / world.dt) && !p.blazing; i++) world.step();
  expect(p.blazing).toBe(true);
}

/**
 * Steers `p` for `seconds` and returns the events. `period` > 0: the stick
 * turns around once in `period` s (a thumb that draws a circle); 0: straight on.
 */
function fly(world: World, p: Player, seconds: number, period: number): GameEvent[] {
  const events: GameEvent[] = [];
  const a0 = Math.atan2(p.vy, p.vx);
  for (let i = 0; i < Math.round(seconds / world.dt); i++) {
    const a = period > 0 ? a0 + ((i * world.dt) / period) * Math.PI * 2 : a0;
    p.command.moveX = Math.cos(a);
    p.command.moveY = Math.sin(a);
    world.step();
    events.push(...world.drainEvents());
  }
  return events;
}

/** A square loop around (x, y) with half-size h. */
function square(x: number, y: number, h: number): number[] {
  return [x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h];
}

describe('flame ring geometry', () => {
  it('finds the loop when the newest segment crosses an old one', () => {
    // A square path that comes back across its first segment.
    const path = [0, 0, 100, 0, 200, 0, 200, 200, 100, 200, 100, -50];
    const trail: number[] = [];
    for (let i = 0; i < path.length; i += 2) trail.push(path[i], path[i + 1], i);
    const out: number[] = [];
    expect(findLoop(trail, 1000, 0, out)).toBe(true);
    // Crossing (100, 0), then the corners (200, 0), (200, 200), (100, 200).
    expect(out).toEqual([100, 0, 200, 0, 200, 200, 100, 200]);
    expect(Math.abs(polygonArea(out))).toBeCloseTo(20000);
    // Too small a loop does not count.
    expect(findLoop(trail, 30000, 0, out)).toBe(false);
  });

  it('closes the loop on a near miss within reach, not farther', () => {
    // The path comes back to 40 units below its first segment without crossing it.
    const path = [0, 0, 100, 0, 200, 0, 200, 200, 100, 200, 100, 40];
    const trail: number[] = [];
    for (let i = 0; i < path.length; i += 2) trail.push(path[i], path[i + 1], i);
    const out: number[] = [];
    expect(findLoop(trail, 1000, 0, out)).toBe(false);
    expect(findLoop(trail, 1000, 30, out)).toBe(false);
    expect(findLoop(trail, 1000, 45, out)).toBe(true);
    // From the closest point (100, 0) along the trail to the newest point.
    expect(out).toEqual([100, 0, 200, 0, 200, 200, 100, 200, 100, 40]);
  });

  it('finds no loop on a path that does not cross itself', () => {
    const trail: number[] = [];
    for (let i = 0; i < 20; i++) trail.push(i * 30, Math.sin(i) * 40, i);
    expect(findLoop(trail, 10, 0, [])).toBe(false);
  });

  it('tells inside from outside', () => {
    const poly = square(0, 0, 100);
    expect(insidePolygon(poly, 0, 0)).toBe(true);
    expect(insidePolygon(poly, 90, -90)).toBe(true);
    expect(insidePolygon(poly, 120, 0)).toBe(false);
    expect(insidePolygon(poly, 0, -101)).toBe(false);
  });
});

describe('flame ring', () => {
  it('a blazing player that flies a loop closes a flame ring, then waits for the cooldown', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    igniteByBoost(world, p);
    world.drainEvents();
    const events = fly(world, p, 3, 1.6);
    const rings = events.filter((e): e is FlameRingEvent => e.type === 'flameRing');
    expect(rings.length).toBe(1);
    expect(rings[0].playerId).toBe(p.id);
    expect(rings[0].radius).toBeGreaterThanOrEqual(ring.minRadius);
    expect(rings[0].points.length).toBeGreaterThanOrEqual(8);
    // The trail is used up; no new trail during the cooldown.
    expect(p.ringCooldown).toBeGreaterThan(0);
    expect(p.trail.length).toBe(0);
  });

  it('a straight flight leaves a trail but closes no ring, and old trail points go', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    const p = world.createPlayer('p', true, 300, 500, CENTER);
    igniteByBoost(world, p);
    const events = fly(world, p, 2.5, 0);
    expect(events.some((e) => e.type === 'flameRing')).toBe(false);
    expect(p.trail.length).toBeGreaterThan(0);
    expect(world.time - p.trail[2]).toBeLessThanOrEqual(ring.trailTime + world.dt);
  });

  it('a player that does not blaze leaves no trail', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    p.command.moveX = 1;
    for (let i = 0; i < 30; i++) world.step();
    expect(p.blazing).toBe(false);
    expect(p.trail.length).toBe(0);
  });

  it('is off with fire.ring.enabled false', () => {
    const world = testWorld((c) => {
      c.fire.ring.enabled = false;
    });
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    igniteByBoost(world, p);
    const events = fly(world, p, 3, 1.6);
    expect(events.some((e) => e.type === 'flameRing')).toBe(false);
    expect(p.trail.length).toBe(0);
  });

  it('the blast throws the food inside outward, breaks big objects and keeps all mass', () => {
    const world = testWorld();
    const s = world.createPlayer('s', true, 300, CENTER - 400, CENTER);
    const inside = addNeutral(world, CENTER + 60, CENTER, 5);
    const outside = addNeutral(world, CENTER + 300, CENTER, 5);
    const rock = world.spawnNeutral(CENTER - 50, CENTER + 30, 3);
    const before = world.totalMass();
    explodeFlameRing(world, s, square(CENTER, CENTER, 150));
    world.flush();
    expect(inside.vx).toBeGreaterThan(300);
    expect(Math.abs(inside.vy)).toBeLessThan(inside.vx);
    expect(outside.vx).toBe(0);
    expect(rock.alive).toBe(false);
    const pieces = world.entities.filter((e) => isNeutral(e) && e !== inside && e !== outside);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    // The pieces fly away from the center (to the lower left, where the rock was).
    for (const piece of pieces) expect(piece.vx * -50 + piece.vy * 30).toBeGreaterThan(0);
    expect(world.totalMass()).toBeCloseTo(before, 6);
    const ev = world.drainEvents().find((e): e is FlameRingEvent => e.type === 'flameRing');
    expect(ev?.x).toBeCloseTo(CENTER);
    expect(ev?.y).toBeCloseTo(CENTER);
  });

  it('a lighter player inside breaks and dies; a heavier one loses its share and burns', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    const s = world.createPlayer('s', true, 1000, CENTER - 600, CENTER);
    const light = world.createPlayer('light', true, 300, CENTER - 60, CENTER);
    const heavy = world.createPlayer('heavy', true, 4000, CENTER + 60, CENTER);
    const kills: string[] = [];
    world.killListeners.push((victim, killer, cause) => kills.push(`${victim.name}<${killer.name}:${cause}`));
    const before = world.totalMass();
    explodeFlameRing(world, s, square(CENTER, CENTER, 200));
    world.flush();
    expect(light.alive).toBe(false);
    expect(kills).toEqual(['light<s:crashed']);
    expect(heavy.alive).toBe(true);
    expect(heavy.mass).toBeCloseTo(4000 * (1 - ring.heavyShare), 6);
    expect(heavy.burnTimer).toBeGreaterThan(0);
    expect(world.totalMass()).toBeCloseTo(before, 6);
    const events = world.drainEvents();
    expect(events.some((e) => e.type === 'burn' && e.targetId === heavy.id && e.playerId === s.id)).toBe(true);
  });

  it('spares protected and blazing players and the owner; a burn-immune one loses pieces but does not burn', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    const s = world.createPlayer('s', true, 1000, CENTER, CENTER);
    const fresh = world.createPlayer('fresh', true, 300, CENTER - 100, CENTER);
    fresh.spawnProtection = 2;
    const hot = world.createPlayer('hot', true, 300, CENTER + 100, CENTER);
    hot.blazing = true;
    hot.heat = 1;
    const immune = world.createPlayer('immune', true, 4000, CENTER, CENTER + 120);
    immune.burnImmune = 2;
    explodeFlameRing(world, s, square(CENTER, CENTER, 200));
    world.flush();
    for (const p of [s, fresh, hot, immune]) expect(p.alive).toBe(true);
    expect(fresh.mass).toBe(300);
    expect(hot.mass).toBe(300);
    expect(s.mass).toBe(1000);
    expect(immune.mass).toBeCloseTo(4000 * (1 - ring.heavyShare), 6);
    expect(immune.burnTimer).toBe(0);
    expect(world.drainEvents().some((e) => e.type === 'burn')).toBe(false);
  });

  it('the pieces of the players inside fly to the owner of the ring, and it collects them', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    // The owner waits 450 units to the left of the ring; the heavy player is inside.
    const s = world.createPlayer('s', true, 1000, CENTER - 450, CENTER);
    const heavy = world.createPlayer('heavy', true, 3000, CENTER + 60, CENTER);
    const total = world.totalMass();
    explodeFlameRing(world, s, square(CENTER, CENTER, 200));
    world.flush();
    const broken = 3000 * ring.heavyShare;
    const pieces = world.ringPieces.slice();
    expect(pieces.length).toBeGreaterThanOrEqual(8);
    for (const n of pieces) expect(n.seekId).toBe(s.id);
    // The blast pushes them out first: away from the center (most of them to the right).
    expect(pieces.filter((n) => n.vx - heavy.vx > 0).length).toBeGreaterThan(pieces.length / 2);
    for (let i = 0; i < Math.round(2.5 / world.dt); i++) world.step();
    // The owner caught nearly all of them; the heavy player got none back.
    expect(s.mass - 1000).toBeGreaterThan(broken * 0.85);
    expect(heavy.mass).toBeLessThan(3000 - broken * 0.95);
    expect(world.totalMass()).toBeCloseTo(total, 3);
  });

  it('ring pieces become plain food when the owner dies', () => {
    const world = testWorld();
    const s = world.createPlayer('s', true, 1000, CENTER - 450, CENTER);
    world.createPlayer('heavy', true, 3000, CENTER + 60, CENTER);
    explodeFlameRing(world, s, square(CENTER, CENTER, 200));
    world.flush();
    const pieces = world.ringPieces.slice();
    expect(pieces.length).toBeGreaterThan(0);
    world.removeEntity(s);
    world.step();
    expect(world.ringPieces.length).toBe(0);
    for (const n of pieces) expect(n.seekId).toBe(-1);
  });

  it('a ring flown around a lighter player kills it', () => {
    // No gravity: the victim stays where it is and does not fall into the fireball.
    const noGravity = (c: World['config']): void => {
      c.gravity.G = 0;
    };
    // Fly the loop once without a target to learn where it closes (the world is deterministic).
    const probe = testWorld(noGravity);
    const q = probe.createPlayer('p', true, 300, CENTER, CENTER);
    igniteByBoost(probe, q);
    probe.drainEvents();
    const loop = fly(probe, q, 3, 1.6).find((e): e is FlameRingEvent => e.type === 'flameRing');
    expect(loop).toBeDefined();

    const world = testWorld(noGravity);
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    igniteByBoost(world, p);
    const victim = world.createPlayer('victim', true, 100, loop!.x, loop!.y);
    world.drainEvents();
    const events = fly(world, p, 3, 1.6);
    expect(victim.alive).toBe(false);
    const ringAt = events.findIndex((e) => e.type === 'flameRing');
    const killAt = events.findIndex((e) => e.type === 'playerKilled' && e.victimId === victim.id && e.cause === 'crashed');
    expect(ringAt).toBeGreaterThanOrEqual(0);
    expect(killAt).toBeGreaterThan(ringAt);
  });
});
