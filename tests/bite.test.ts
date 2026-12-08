import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import { CENTER, testWorld } from './helpers';

type BiteEvent = Extract<GameEvent, { type: 'bite' }>;

describe('bites', () => {
  it('a caught player loses a share to the biter, lives on, flies away and is safe for a while', () => {
    const world = testWorld();
    const cfg = world.config.absorption;
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 500, CENTER + 5, CENTER);
    const kills: string[] = [];
    world.killListeners.push((v) => kills.push(v.name));
    const total = world.totalMass();
    world.step();
    const events = world.drainEvents();

    expect(prey.alive).toBe(true);
    expect(kills).toEqual([]);
    expect(prey.mass).toBeCloseTo(500 * (1 - cfg.biteShare), 6);
    expect(big.mass).toBeCloseTo(2000 + 500 * cfg.biteShare, 6);
    expect(world.totalMass()).toBeCloseTo(total, 6);
    expect(prey.hitProtection).toBeGreaterThan(0);
    // Thrown away from the biter (to the right), much faster than it was.
    expect(prey.vx - big.vx).toBeGreaterThan(cfg.biteThrow * 0.5);

    const bite = events.find((e): e is BiteEvent => e.type === 'bite');
    expect(bite?.playerId).toBe(big.id);
    expect(bite?.targetId).toBe(prey.id);
    expect(bite?.mass).toBeCloseTo(500 * cfg.biteShare, 6);
    expect(events.some((e) => e.type === 'playerKilled')).toBe(false);

    // Nobody bites it again while it is safe, even when it is caught again at once.
    prey.setPosition(CENTER + 5, CENTER);
    prey.vx = 0;
    prey.vy = 0;
    const before = prey.mass;
    world.step();
    expect(prey.mass).toBe(before);
    expect(world.drainEvents().some((e) => e.type === 'bite')).toBe(false);
  });

  it('a prey that would drop below the minimum mass is absorbed whole and dies', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 150, CENTER + 5, CENTER);
    const total = world.totalMass();
    world.step();
    expect(prey.alive).toBe(false);
    expect(big.mass).toBeCloseTo(2150, 6);
    expect(world.totalMass()).toBeCloseTo(total, 6);
    const events = world.drainEvents();
    expect(events.some((e) => e.type === 'playerKilled' && e.victimId === prey.id && e.cause === 'absorbed')).toBe(true);
    expect(events.some((e) => e.type === 'bite')).toBe(false);
  });

  it('two biters in one tick take only one bite', () => {
    const world = testWorld();
    const cfg = world.config.absorption;
    const a = world.createPlayer('a', true, 3000, CENTER - 40, CENTER);
    const b = world.createPlayer('b', true, 2500, CENTER + 40, CENTER);
    const prey = world.createPlayer('prey', true, 400, CENTER, CENTER);
    world.step();
    expect(prey.alive).toBe(true);
    expect(prey.mass).toBeCloseTo(400 * (1 - cfg.biteShare), 6);
    expect(world.drainEvents().filter((e) => e.type === 'bite').length).toBe(1);
    expect(a.mass + b.mass).toBeCloseTo(5500 + 400 * cfg.biteShare, 6);
  });

  it('biteShare 0 absorbs the prey whole, as before', () => {
    const world = testWorld((c) => {
      c.absorption.biteShare = 0;
    });
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 500, CENTER + 5, CENTER);
    world.step();
    expect(prey.alive).toBe(false);
    expect(big.mass).toBeCloseTo(2500, 6);
  });
});
