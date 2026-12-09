import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import type { World } from '../src/core/World';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { blastFalloff, blastShare, findLoop, formFireball, insidePolygon, polygonArea } from '../src/systems/FlameRingSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

type FlameRingEvent = Extract<GameEvent, { type: 'flameRing' }>;
type FireballEvent = Extract<GameEvent, { type: 'fireball' }>;
type BlastEvent = Extract<GameEvent, { type: 'fireballBlast' }>;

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

/** Steps until the next fireball blast (at most 5 s) and returns the events up to it and of its tick. */
function untilBlast(world: World): GameEvent[] {
  const events: GameEvent[] = [];
  for (let i = 0; i < Math.round(5 / world.dt); i++) {
    world.step();
    const tick = world.drainEvents();
    events.push(...tick);
    if (tick.some((e) => e.type === 'fireballBlast')) return events;
  }
  throw new Error('No blast');
}

/** A square loop around (x, y) with half-size h. */
function square(x: number, y: number, h: number): number[] {
  return [x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h];
}

/** Share of its mass a burning player keeps in one tick. */
function burnTick(world: World): number {
  return 1 - world.config.fire.burnRate * world.dt;
}

/** No gravity: the players stay where the test puts them. */
const noGravity = (c: World['config']): void => {
  c.gravity.G = 0;
};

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

  it('the blast share grows with the fireball and falls with the distance', () => {
    const ring = testWorld().config.fire.ring;
    expect(blastShare(ring.minRadius, ring)).toBeCloseTo(ring.smallShare);
    expect(blastShare(ring.bigRadius, ring)).toBeCloseTo(ring.bigShare);
    expect(blastShare(ring.bigRadius * 3, ring)).toBeCloseTo(ring.bigShare);
    expect(blastShare((ring.minRadius + ring.bigRadius) / 2, ring)).toBeCloseTo((ring.smallShare + ring.bigShare) / 2);
    expect(blastFalloff(0, 100, 250)).toBe(1);
    expect(blastFalloff(100, 100, 250)).toBe(1);
    expect(blastFalloff(175, 100, 250)).toBeCloseTo(0.25);
    expect(blastFalloff(250, 100, 250)).toBe(0);
    expect(blastFalloff(400, 100, 100)).toBe(0);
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
    // The loop became a fireball at its center.
    const ball = events.find((e): e is FireballEvent => e.type === 'fireball');
    expect(ball?.playerId).toBe(p.id);
    expect(ball?.x).toBeCloseTo(rings[0].x);
    expect(ball?.radius).toBeCloseTo(rings[0].radius);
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

  it('a ring flown around a lighter player traps it, and the blast kills it', () => {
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
    expect(events.some((e) => e.type === 'flameRing')).toBe(true);
    // Boost costs mass: the owner lets go, so it is still heavy enough to crash the victim at the blast.
    p.command.boost = false;
    events.push(...fly(world, p, world.config.fire.ring.fuse + 0.2, 1.6));
    expect(victim.alive).toBe(false);
    const ball = events.find((e): e is FireballEvent => e.type === 'fireball');
    expect(ball?.trapped).toEqual([victim.id]);
    expect(ball?.formed).toBe(true);
    // The trap and the fireball kill count for the owner, and the blast names its victim.
    expect(p.stats.traps).toBe(1);
    expect(p.stats.ringKills).toBe(1);
    const blast = events.find((e) => e.type === 'fireballBlast');
    expect(blast?.type === 'fireballBlast' && blast.victims).toEqual([{ id: victim.id, name: 'victim', killed: true, mass: expect.closeTo(100, 0) }]);
    // The damage is the whole mass of the killed player.
    expect(p.stats.ringDamage).toBeCloseTo(100, 0);
    const blastAt = events.findIndex((e) => e.type === 'fireballBlast');
    const killAt = events.findIndex((e) => e.type === 'playerKilled' && e.victimId === victim.id && e.cause === 'crashed');
    expect(blastAt).toBeGreaterThanOrEqual(0);
    expect(killAt).toBeGreaterThan(blastAt);
  });
});

describe('fireball', () => {
  it('forms at the center of the loop with its area, counts down 3, 2, 1 and explodes after the fuse', () => {
    const world = testWorld();
    const ring = world.config.fire.ring;
    const s = world.createPlayer('s', true, 300, CENTER - 600, CENTER);
    const b = formFireball(world, s, square(CENTER, CENTER, 150));
    const radius = Math.sqrt((300 * 300) / Math.PI);
    expect(b.radius).toBeCloseTo(radius);
    expect(b.reach).toBeCloseTo(radius * ring.blastReach);
    expect(world.fireballs).toEqual([b]);
    const formed = world.drainEvents();
    expect(formed.map((e) => e.type)).toEqual(['flameRing', 'fireball']);
    const start = world.time;
    const events = [...formed, ...untilBlast(world)];
    const counts = events.filter((e): e is FireballEvent => e.type === 'fireball').map((e) => Math.ceil(e.left - 1e-3));
    expect(counts).toEqual([3, 2, 1]);
    const blast = events.find((e): e is BlastEvent => e.type === 'fireballBlast');
    expect(blast).toMatchObject({ id: b.id, playerId: s.id, radius: b.radius, reach: b.reach });
    expect(world.time - start).toBeCloseTo(ring.fuse + world.dt, 6);
    expect(world.fireballs.length).toBe(0);
    // A small loop still makes a fireball of the smallest radius.
    expect(formFireball(world, s, square(CENTER, CENTER, 10)).radius).toBe(ring.minRadius);
  });

  it('a trapped player cannot leave until the blast, nobody comes in from outside, and the owner goes freely', () => {
    const world = testWorld(noGravity);
    const s = world.createPlayer('s', true, 1000, CENTER - 40, CENTER);
    const trapped = world.createPlayer('trapped', true, 3000, CENTER + 60, CENTER);
    // Not heavy enough to bite the owner, and it passes the trapped player at a distance.
    const outside = world.createPlayer('outside', true, 1100, CENTER - 20, CENTER + 330);
    const b = formFireball(world, s, square(CENTER, CENTER, 150));
    expect(b.trapped).toEqual([trapped]);
    s.command.moveX = -1;
    trapped.command.moveX = 1;
    outside.command.moveY = -1;
    let deepest = Infinity;
    let farthest = 0;
    for (let i = 0; i < Math.round(2.5 / world.dt); i++) {
      world.step();
      farthest = Math.max(farthest, Math.hypot(trapped.x - b.x, trapped.y - b.y));
      deepest = Math.min(deepest, Math.hypot(outside.x - b.x, outside.y - b.y));
    }
    // The wall keeps the body of the trapped player inside the fireball.
    expect(farthest).toBeLessThanOrEqual(b.radius - trapped.radius + 1e-6);
    expect(trapped.x - b.x).toBeGreaterThan(b.radius - trapped.radius - 5);
    // The owner flew out; the other player stopped at the edge (it bounced off).
    expect(Math.hypot(s.x - b.x, s.y - b.y)).toBeGreaterThan(b.radius + s.radius);
    expect(deepest).toBeGreaterThanOrEqual(b.radius + outside.radius - 1e-6);
    expect(deepest).toBeLessThan(b.radius + outside.radius + 20);
    // After the blast the trapped player can go.
    untilBlast(world);
    for (let i = 0; i < Math.round(1 / world.dt); i++) world.step();
    expect(Math.hypot(trapped.x - b.x, trapped.y - b.y)).toBeGreaterThan(b.radius);
  });

  it('the blast takes the full share inside, less with the distance, nothing past the reach, and keeps all mass', () => {
    const world = testWorld(noGravity);
    const ring = world.config.fire.ring;
    const s = world.createPlayer('s', true, 1000, CENTER - 1500, CENTER);
    // The radius of the fireball of this square; the players are there when it forms.
    const R = Math.max(ring.minRadius, Math.sqrt((300 * 300) / Math.PI));
    const at = [0, 1.5, 2, ring.blastReach * 1.05];
    // At different angles, so that the bodies do not touch; the outer ones do not touch the fireball.
    const players = at.map((k, i) => {
      const a = (i * Math.PI * 2) / 3;
      return world.createPlayer(`p${i}`, true, 4000, CENTER + R * k * Math.cos(a), CENTER + R * k * Math.sin(a));
    });
    const b = formFireball(world, s, square(CENTER, CENTER, 150));
    world.drainEvents();
    expect(b.radius).toBeCloseTo(R, 6);
    expect(b.trapped).toEqual([players[0]]);
    expect(R * 1.5 - R).toBeGreaterThan(players[1].radius);
    const before = world.totalMass();
    const events = untilBlast(world);
    const full = blastShare(R, ring);
    const lost = players.map((p) => 1 - p.mass / 4000);
    // The burning player also burned for the rest of the tick of the blast.
    expect(1 - (1 - lost[0]) / burnTick(world)).toBeCloseTo(full, 6);
    expect(lost[1]).toBeCloseTo(full * blastFalloff(R * 1.5, R, b.reach), 6);
    expect(lost[2]).toBeCloseTo(full * blastFalloff(R * 2, R, b.reach), 6);
    expect(lost[0]).toBeGreaterThan(lost[1]);
    expect(lost[1]).toBeGreaterThan(lost[2]);
    expect(lost[2]).toBeGreaterThan(0);
    expect(lost[3]).toBe(0);
    // Only the body that touches the fireball catches fire.
    expect(players[0].burnTimer).toBeGreaterThan(0);
    expect(players[1].burnTimer).toBe(0);
    expect(events.find((e) => e.type === 'fireballBlast')).toMatchObject({ hits: 3, kills: 0 });
    expect(s.mass).toBe(1000);
    expect(world.totalMass()).toBeCloseTo(before, 6);
  });

  it('a bigger fireball hurts more', () => {
    const lossFor = (half: number): number => {
      const world = testWorld(noGravity);
      const s = world.createPlayer('s', true, 1000, CENTER - 2500, CENTER);
      const t = world.createPlayer('t', true, 4000, CENTER, CENTER);
      formFireball(world, s, square(CENTER, CENTER, half));
      untilBlast(world);
      return 1 - t.mass / 4000;
    };
    expect(lossFor(250)).toBeGreaterThan(lossFor(110) + 0.05);
  });

  it('a lighter player inside breaks and dies at the blast, not before; a heavier one loses its share and burns', () => {
    const world = testWorld(noGravity);
    const s = world.createPlayer('s', true, 1000, CENTER - 600, CENTER);
    const light = world.createPlayer('light', true, 300, CENTER - 60, CENTER);
    const heavy = world.createPlayer('heavy', true, 4000, CENTER + 60, CENTER);
    const kills: string[] = [];
    world.killListeners.push((victim, killer, cause) => kills.push(`${victim.name}<${killer.name}:${cause}`));
    const b = formFireball(world, s, square(CENTER, CENTER, 200));
    expect(b.trapped).toEqual([light, heavy]);
    const before = world.totalMass();
    for (let i = 0; i < Math.round(2.5 / world.dt); i++) world.step();
    expect(light.alive).toBe(true);
    const events = untilBlast(world);
    world.flush();
    expect(light.alive).toBe(false);
    expect(kills).toEqual(['light<s:crashed']);
    expect(heavy.alive).toBe(true);
    expect(heavy.mass).toBeCloseTo(4000 * (1 - blastShare(b.radius, world.config.fire.ring)) * burnTick(world), 6);
    expect(heavy.burnTimer).toBeGreaterThan(0);
    expect(world.totalMass()).toBeCloseTo(before, 6);
    expect(events.some((e) => e.type === 'burn' && e.targetId === heavy.id && e.playerId === s.id)).toBe(true);
    expect(events.find((e) => e.type === 'fireballBlast')).toMatchObject({ hits: 2, kills: 1 });
    // The score counts them for the owner.
    expect([s.stats.ringKills, s.stats.ringHits, s.stats.kills]).toEqual([1, 1, 1]);
    // The damage: all of the light player and the share of the heavy one.
    const blast = events.find((e) => e.type === 'fireballBlast');
    const victims = blast?.type === 'fireballBlast' ? (blast.victims ?? []) : [];
    expect(victims.find((v) => v.id === heavy.id)?.mass).toBeCloseTo(4000 * blastShare(b.radius, world.config.fire.ring), 6);
    expect(s.stats.ringDamage).toBeCloseTo(victims.reduce((sum, v) => sum + v.mass, 0), 6);
  });

  it('spares only the owner: no protection counts in the reach of the blast; a burn-immune one loses pieces but does not burn', () => {
    const world = testWorld(noGravity);
    const ring = world.config.fire.ring;
    const fuse = ring.fuse;
    // The owner in the middle; the bodies and the shield ring do not touch.
    // Spawn protection keeps a player out of the trap; the hot and the
    // shielded players are outside the fireball, in the reach of the blast.
    const s = world.createPlayer('s', true, 1000, CENTER, CENTER);
    const fresh = world.createPlayer('fresh', true, 300, CENTER - 200, CENTER);
    fresh.spawnProtection = fuse + 1;
    const hot = world.createPlayer('hot', true, 300, CENTER + 520, CENTER);
    hot.blazing = true;
    hot.heat = 1;
    const shielded = world.createPlayer('shielded', true, 300, CENTER, CENTER - 520);
    shielded.repulseProtection = fuse + 1;
    const immune = world.createPlayer('immune', true, 4000, CENTER, CENTER + 200);
    immune.burnImmune = fuse + 2;
    const b = formFireball(world, s, square(CENTER, CENTER, 300));
    expect(b.trapped).toEqual([immune]);
    expect(Math.hypot(hot.x - b.x, hot.y - b.y)).toBeGreaterThan(b.radius + hot.radius);
    expect(Math.hypot(shielded.x - b.x, shielded.y - b.y)).toBeLessThan(b.reach * 0.7);
    // The hot player keeps its flame: it flies fast.
    for (let i = 0; i < Math.round(fuse / world.dt) - 1; i++) {
      hot.heat = 1;
      world.step();
    }
    hot.heat = 1;
    const events = untilBlast(world);
    world.flush();
    // The protected ones live (the owner could not absorb them now), but all lose their share.
    for (const p of [s, fresh, hot, shielded, immune]) expect(p.alive).toBe(true);
    const full = blastShare(b.radius, ring);
    expect(fresh.mass).toBeLessThan(300 * (1 - full) + 1e-6);
    const outer = 300 * (1 - full * blastFalloff(520, b.radius, b.reach));
    expect(hot.mass).toBeCloseTo(outer, 6);
    expect(shielded.mass).toBeCloseTo(outer, 6);
    expect(s.mass).toBe(1000);
    expect(immune.mass).toBeCloseTo(4000 * (1 - full), 6);
    expect(immune.burnTimer).toBe(0);
    expect(events.some((e) => e.type === 'burn' && e.targetId === immune.id)).toBe(false);
  });

  it('nothing saves a trapped player at the blast: not a late push, a flame or a bite', () => {
    /** Player `t` of `mass` is trapped; `how` protects it until the blast. */
    const trappedBlast = (how: 'push' | 'flame' | 'bite', mass: number) => {
      const world = testWorld(noGravity);
      const s = world.createPlayer('s', true, 1000, CENTER - 900, CENTER);
      const t = world.createPlayer('t', true, mass, CENTER + 40, CENTER);
      const kills: string[] = [];
      world.killListeners.push((victim, killer, cause) => kills.push(`${victim.name}<${killer.name}:${cause}`));
      const b = formFireball(world, s, square(CENTER, CENTER, 200));
      expect(b.trapped).toEqual([t]);
      let protectedAtBlast = false;
      for (let i = 0; i < Math.round(5 / world.dt) && world.fireballs.length > 0; i++) {
        if (how === 'push' && b.explodeAt - world.time < 1.5) t.command.repulse = true;
        if (how === 'flame') {
          t.heat = 1;
          t.blazing = true;
        }
        if (how === 'bite') t.hitProtection = 1;
        protectedAtBlast = how === 'push' ? t.repulseProtection > 0 : how === 'flame' ? t.blazing : t.hitProtection > 0;
        world.step();
      }
      expect(world.fireballs.length).toBe(0);
      expect(protectedAtBlast).toBe(true);
      world.flush();
      return { share: blastShare(b.radius, world.config.fire.ring), t, kills };
    };
    for (const how of ['push', 'flame', 'bite'] as const) {
      // Heavier than the owner: it loses the full share.
      const heavy = trappedBlast(how, 3000);
      expect(heavy.t.alive).toBe(true);
      expect(heavy.t.mass).toBeLessThan(3000 * (1 - heavy.share * 0.95));
      // Light enough for the owner: it breaks and dies.
      const light = trappedBlast(how, 300);
      expect(light.t.alive).toBe(false);
      expect(light.kills).toEqual(['t<s:crashed']);
    }
  });

  it('the pieces of the players fly to the owner, and it collects them', () => {
    const world = testWorld(noGravity);
    const ring = world.config.fire.ring;
    // The owner waits 450 units to the left of the fireball; the heavy player is inside.
    const s = world.createPlayer('s', true, 1000, CENTER - 450, CENTER);
    const heavy = world.createPlayer('heavy', true, 3000, CENTER + 60, CENTER);
    const b = formFireball(world, s, square(CENTER, CENTER, 200));
    untilBlast(world);
    const total = world.totalMass();
    const broken = 3000 * blastShare(b.radius, ring);
    const pieces = world.ringPieces.slice();
    expect(pieces.length).toBeGreaterThanOrEqual(8);
    for (const n of pieces) expect(n.seekId).toBe(s.id);
    // The blast pushes them out first: away from the center (most of them to the right).
    expect(pieces.filter((n) => n.vx - heavy.vx > 0).length).toBeGreaterThan(pieces.length / 2);
    const ownerBefore = s.mass;
    for (let i = 0; i < Math.round(2.5 / world.dt); i++) world.step();
    // The owner caught nearly all of them; the heavy player got none back.
    expect(s.mass - ownerBefore).toBeGreaterThan(broken * 0.85);
    expect(heavy.mass).toBeLessThan(3000 - broken * 0.95);
    expect(world.totalMass()).toBeCloseTo(total, 3);
  });

  it('the pieces of a small player never burn away: the owner collects them while it flies on at full boost', () => {
    const world = testWorld(noGravity);
    const s = world.createPlayer('s', true, 1500, CENTER - 600, CENTER);
    // 120 mass: 8 crash pieces of 15 would burn away as dust; ring pieces do not.
    const small = world.createPlayer('small', true, 120, CENTER + 30, CENTER);
    formFireball(world, s, square(CENTER, CENTER, 200));
    const total = world.totalMass();
    s.command.moveY = 1;
    s.command.boost = true;
    untilBlast(world);
    expect(small.alive).toBe(false);
    const pieces = world.ringPieces.slice();
    expect(pieces.length).toBeGreaterThan(0);
    for (const n of pieces) expect(n.mass).toBeGreaterThanOrEqual(world.config.fire.dustMass);
    const caught = pieces.reduce((m, n) => m + n.mass, 0);
    expect(caught).toBeCloseTo(120, 6);
    const eaten = new Set<number>();
    for (let i = 0; i < Math.round(world.config.fire.ring.seekTime / world.dt); i++) {
      world.step();
      for (const e of world.drainEvents()) if (e.type === 'absorb' && e.absorberId === s.id) eaten.add(e.preyId);
    }
    // It caught them all, far away and at full speed (no other player is there).
    expect(pieces.every((n) => eaten.has(n.id))).toBe(true);
    expect(world.totalMass()).toBeCloseTo(total, 3);
  });

  it('when the owner dies before the blast, nobody dies and the pieces are plain food', () => {
    const world = testWorld(noGravity);
    const s = world.createPlayer('s', true, 1000, CENTER - 450, CENTER);
    const light = world.createPlayer('light', true, 300, CENTER - 60, CENTER);
    const heavy = world.createPlayer('heavy', true, 3000, CENTER + 60, CENTER);
    formFireball(world, s, square(CENTER, CENTER, 200));
    world.step();
    world.removePlayer(s);
    untilBlast(world);
    expect(light.alive).toBe(true);
    expect(light.mass).toBeLessThan(300);
    expect(heavy.mass).toBeLessThan(3000);
    expect(world.ringPieces.length).toBe(0);
  });

  it('the blast throws the food inside outward, breaks big objects and keeps all mass', () => {
    const world = testWorld(noGravity);
    const s = world.createPlayer('s', true, 300, CENTER - 1200, CENTER);
    const b = formFireball(world, s, square(CENTER, CENTER, 150));
    const inside = addNeutral(world, CENTER + 60, CENTER, 5);
    const outside = addNeutral(world, CENTER + b.radius + 40, CENTER, 5);
    const rock = world.spawnNeutral(CENTER - 50, CENTER + 30, 3);
    const before = world.totalMass();
    untilBlast(world);
    world.flush();
    expect(inside.vx).toBeGreaterThan(300);
    expect(Math.abs(inside.vy)).toBeLessThan(inside.vx);
    expect(Math.abs(outside.vx)).toBeLessThan(50);
    expect(rock.alive).toBe(false);
    const pieces = world.entities.filter((e) => isNeutral(e) && e !== inside && e !== outside);
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    // The pieces fly away from the center (to the lower left, where the rock was).
    for (const piece of pieces) expect(piece.vx * -50 + piece.vy * 30).toBeGreaterThan(0);
    expect(world.totalMass()).toBeCloseTo(before, 6);
  });

  it('with no fuse the loop explodes at once, as the flame ring before the fireball', () => {
    const world = testWorld((c) => {
      c.fire.ring.fuse = 0;
      c.fire.ring.blastReach = 1;
    });
    const s = world.createPlayer('s', true, 1000, CENTER - 600, CENTER);
    const heavy = world.createPlayer('heavy', true, 4000, CENTER + 60, CENTER);
    const near = world.createPlayer('near', true, 4000, CENTER + 260, CENTER);
    const b = formFireball(world, s, square(CENTER, CENTER, 200));
    world.flush();
    expect(world.fireballs.length).toBe(0);
    expect(heavy.mass).toBeCloseTo(4000 * (1 - blastShare(b.radius, world.config.fire.ring)), 6);
    expect(near.mass).toBe(4000);
    expect(world.drainEvents().map((e) => e.type).slice(0, 2)).toEqual(['flameRing', 'fireballBlast']);
  });
});
