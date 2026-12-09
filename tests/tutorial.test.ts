import { describe, expect, it } from 'vitest';
import { createConfig } from '../src/core/GameConfig';
import { Kind } from '../src/entities/Entity';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { gravityRange } from '../src/physics/MassModel';
import { TutorialScript, tutorialConfig, type TutorialStep } from '../src/tutorial/TutorialScript';

/** A tutorial with the real rules; `levels` turns the compression levels (and the compress lesson) on. */
function newScript(levels = false): TutorialScript {
  const cfg = createConfig();
  cfg.compression.enabled = levels;
  return new TutorialScript(tutorialConfig(cfg));
}

/** Smallest distance between the player and a world wall since the last reset. */
let minWallGap = Infinity;

/** One tick in the same order as the game: script, world, events. */
function tick(s: TutorialScript): void {
  s.update(s.world.dt);
  s.world.step();
  s.handleEvents(s.world.drainEvents());
  const p = s.local;
  if (p) {
    const { width, height } = s.world.config.world;
    minWallGap = Math.min(minWallGap, p.x, p.y, width - p.x, height - p.y);
  }
}

function steer(p: Player, x: number, y: number, boost = false): void {
  const dx = x - p.x;
  const dy = y - p.y;
  const d = Math.hypot(dx, dy) || 1;
  p.command.moveX = dx / d;
  p.command.moveY = dy / d;
  p.command.boost = boost;
}

/** Runs ticks with a simple player brain until the lesson changes (or the time is up). */
function play(s: TutorialScript, brain: (p: Player) => void, seconds: number): void {
  const start: TutorialStep = s.step;
  const startIndex = s.stepIndex;
  const ticks = Math.round(seconds / s.world.dt);
  for (let i = 0; i < ticks; i++) {
    const p = s.local;
    if (p) brain(p);
    tick(s);
    if (s.stepIndex !== startIndex || s.phase === 'finished') return;
  }
  throw new Error(`lesson ${start} was not done in ${seconds} s (phase ${s.phase})`);
}

/** Goes to the closest object it can absorb in the marked area, like a player who follows the marker. */
function eatNearest(s: TutorialScript, p: Player): void {
  const zone = s.target;
  let best = Infinity;
  let tx = zone ? zone.x : p.x;
  let ty = zone ? zone.y : p.y;
  for (const e of s.world.entities) {
    if (e.kind === Kind.Player || p.mass < e.mass * s.world.config.absorption.ratio) continue;
    if (zone && Math.hypot(e.x - zone.x, e.y - zone.y) > zone.radius + 150) continue;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d < best) {
      best = d;
      tx = e.x;
      ty = e.y;
    }
  }
  steer(p, tx, ty);
}

/** Boosts and flies a circle of radius `r` around the marked target (counterclockwise), like a player who follows the ring. */
function circleTarget(s: TutorialScript, p: Player, r: number): void {
  const zone = s.target;
  if (!zone || s.phase !== 'task') {
    p.command.moveX = 0;
    p.command.moveY = 0;
    p.command.boost = false;
    return;
  }
  const a = Math.atan2(p.y - zone.y, p.x - zone.x) + 0.6;
  steer(p, zone.x + Math.cos(a) * r, zone.y + Math.sin(a) * r, true);
}

function playerNamed(s: TutorialScript, name: string): Player | undefined {
  return s.world.players.find((p) => p.name === name);
}

describe('tutorial', () => {
  it('starts with the move lesson in a calm world with only the player', () => {
    const s = newScript();
    expect(s.step).toBe('move');
    expect(s.phase).toBe('task');
    expect(s.target).not.toBeNull();
    expect(s.world.players.map((p) => p.name)).toEqual(['You']);
  });

  it.each([false, true])('can be played from the first lesson to the end with the real rules (levels on: %s)', (levels) => {
    const s = newScript(levels);
    minWallGap = Infinity;
    play(s, (p) => s.target && steer(p, s.target.x, s.target.y), 10);
    expect(s.step).toBe('eat');

    play(s, (p) => eatNearest(s, p), 30);
    expect(s.step).toBe('absorb');

    play(
      s,
      (p) => {
        const snack = playerNamed(s, 'Snack');
        if (snack) steer(p, snack.x, snack.y);
        else {
          p.command.moveX = 0;
          p.command.moveY = 0;
        }
      },
      40,
    );
    expect(s.step).toBe('escape');
    expect(playerNamed(s, 'Big')).toBeDefined();

    play(
      s,
      (p) => {
        const big = playerNamed(s, 'Big');
        // Boost away until the lesson is done, then stop (like a player).
        if (big) steer(p, 2 * p.x - big.x, 2 * p.y - big.y, s.phase === 'task');
        if (s.phase !== 'task') {
          p.command.moveX = 0;
          p.command.moveY = 0;
        }
      },
      20,
    );
    expect(s.step).toBe('fire');
    expect(playerNamed(s, 'Giant')).toBeDefined();

    // Boost straight at Giant: the player catches fire on the way and burns it.
    play(
      s,
      (p) => {
        const giant = playerNamed(s, 'Giant');
        if (giant && s.phase === 'task') steer(p, giant.x, giant.y, true);
        else {
          p.command.moveX = 0;
          p.command.moveY = 0;
          p.command.boost = false;
        }
      },
      15,
    );
    expect(s.step).toBe('trap');
    expect(playerNamed(s, 'Snack')).toBeDefined();

    // Catch fire and fly around Snack: the loop traps it, and the blast breaks it.
    const traps: number[] = [];
    const blasts: number[] = [];
    play(
      s,
      (p) => {
        circleTarget(s, p, s.target?.radius ?? 0);
        if (s.phase === 'info' && traps.length === 0) traps.push(s.world.time);
        if (s.phase === 'success' && blasts.length === 0) blasts.push(s.world.time);
      },
      30,
    );
    expect(traps.length).toBe(1);
    expect(blasts.length).toBe(1);
    expect(playerNamed(s, 'Snack')).toBeUndefined();
    expect(s.step).toBe('push');

    play(
      s,
      (p) => {
        p.command.moveX = 0;
        p.command.moveY = 0;
        p.command.boost = false;
        p.command.repulse = true;
      },
      10,
    );
    if (levels) {
      expect(s.step).toBe('compress');
      // The heavy push rocks are gone: they would pull the player around.
      expect(s.world.entities.some((e) => isNeutral(e) && e.typeIndex === 3)).toBe(false);
      play(s, (p) => eatNearest(s, p), 60);
      expect(s.local?.compressionLevel).toBeGreaterThanOrEqual(1);
    }
    expect(s.phase).toBe('finished');
    // The lessons lead toward the open middle: the player does not end up at a wall.
    expect(minWallGap).toBeGreaterThan(800);
  });

  it('finishes the compress lesson when the player compressed before it', () => {
    const s = newScript(true);
    while (s.step !== 'compress') {
      (s as unknown as { next(): void }).next();
    }
    const p = s.local;
    expect(p).toBeDefined();
    if (!p) return;
    p.mass = 500;
    tick(s);
    expect(p.compressionLevel).toBeGreaterThanOrEqual(1);
    for (let i = 0; i < 3 && s.phase === 'task'; i++) tick(s);
    expect(s.phase).toBe('success');
  });

  it('starts the escape lesson again when Big catches the player', () => {
    const s = newScript();
    // Jump to the escape lesson.
    while (s.step !== 'escape') {
      (s as unknown as { next(): void }).next();
    }
    const big = playerNamed(s, 'Big');
    const p = s.local;
    expect(big && p).toBeTruthy();
    if (!big || !p) return;
    const oldId = s.localId;
    p.setPosition(big.x + 1, big.y);
    for (let i = 0; i < 10 && s.localId === oldId; i++) tick(s);
    expect(s.localId).not.toBe(oldId);
    expect(s.step).toBe('escape');
    expect(s.phase).toBe('task');
    expect(s.notices).toContain('Caught! Try again');
    // The player keeps their color, and a new Big waits inside its range.
    const p2 = s.local;
    const big2 = playerNamed(s, 'Big');
    expect(p2 && big2).toBeTruthy();
    if (!p2 || !big2) return;
    expect(p2.color).toBe(p.color);
    const range = gravityRange(big2.mass, big2.compressionLevel, s.world.config);
    expect(Math.hypot(big2.x - p2.x, big2.y - p2.y)).toBeLessThan(range + big2.radius + p2.radius);
  });

  it('starts the fire lesson again when the player hits Giant without fire', () => {
    const s = newScript();
    while (s.step !== 'fire') {
      (s as unknown as { next(): void }).next();
    }
    const giant = playerNamed(s, 'Giant');
    const p = s.local;
    expect(giant && p).toBeTruthy();
    if (!giant || !p) return;
    const oldId = s.localId;
    // Slow and cold: Giant absorbs it.
    p.setPosition(giant.x + 1, giant.y);
    for (let i = 0; i < 10 && s.localId === oldId; i++) tick(s);
    expect(s.localId).not.toBe(oldId);
    expect(s.step).toBe('fire');
    expect(s.phase).toBe('task');
    expect(playerNamed(s, 'Giant')).toBeDefined();
  });

  it('leaves out the compress lesson when the levels are off', () => {
    const s = newScript(false);
    expect(s.stepCount).toBe(7);
    while (s.step !== 'push') {
      (s as unknown as { next(): void }).next();
    }
    (s as unknown as { next(): void }).next();
    expect(s.phase).toBe('finished');
  });

  it('gives a new Snack when the player hits it in the trap lesson', () => {
    const s = newScript();
    while (s.step !== 'trap') {
      (s as unknown as { next(): void }).next();
    }
    const snack = playerNamed(s, 'Snack');
    const p = s.local;
    expect(snack && p).toBeTruthy();
    if (!snack || !p) return;
    // Heavy and cold: the player absorbs Snack instead of trapping it.
    p.mass = 600;
    p.setPosition(snack.x + 1, snack.y);
    for (let i = 0; i < 10 && snack.alive; i++) tick(s);
    expect(snack.alive).toBe(false);
    expect(s.step).toBe('trap');
    expect(s.phase).toBe('task');
    expect(s.notices).toContain('Do not hit Snack: fly around it!');
    const again = playerNamed(s, 'Snack');
    expect(again).toBeDefined();
    expect(again?.id).not.toBe(snack.id);
  });

  it('gives the player time to read before Big chases', () => {
    const s = newScript();
    while (s.step !== 'escape') {
      (s as unknown as { next(): void }).next();
    }
    const id = s.localId;
    // An idle player is not caught in the first 2 s.
    for (let i = 0; i < Math.round(2 / s.world.dt); i++) tick(s);
    expect(s.localId).toBe(id);
  });
});
