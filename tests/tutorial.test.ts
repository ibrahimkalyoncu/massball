import { describe, expect, it } from 'vitest';
import { createConfig } from '../src/core/GameConfig';
import { Kind } from '../src/entities/Entity';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { gravityRange } from '../src/physics/MassModel';
import { PRACTICE_MASS, TutorialScript, tutorialConfig, type TutorialStep } from '../src/tutorial/TutorialScript';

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

function stop(p: Player): void {
  p.command.moveX = 0;
  p.command.moveY = 0;
  p.command.boost = false;
}

/** Runs ticks with a simple player brain until the lesson changes (or the time is up). */
function play(s: TutorialScript, brain: (p: Player) => void, seconds: number): void {
  expect(s.demo).toBe(false);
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

/** What a demo did: seconds to its goal, seconds until the player's turn, and the notices it gave. */
interface DemoRun {
  goal: number;
  total: number;
  notices: string[];
}

/**
 * Ticks through the demo of the current lesson, until the player's turn. The
 * "player" holds boost and pushes toward a wall all the time: the demo must
 * not care.
 */
function watchDemo(s: TutorialScript, seconds = 30): DemoRun {
  expect(s.demo).toBe(true);
  const rewinds = s.rewinds;
  const step = s.step;
  const run: DemoRun = { goal: -1, total: -1, notices: [] };
  const ticks = Math.round(seconds / s.world.dt);
  for (let i = 1; i <= ticks; i++) {
    const p = s.local;
    if (p) {
      p.command.moveX = -1;
      p.command.moveY = 0;
      p.command.boost = true;
      p.command.repulse = true;
    }
    tick(s);
    run.notices.push(...s.notices);
    s.notices.length = 0;
    if (run.goal < 0 && s.phase !== 'task') run.goal = i * s.world.dt;
    if (s.rewinds !== rewinds) {
      run.total = i * s.world.dt;
      expect(s.demo).toBe(false);
      expect(s.step).toBe(step);
      expect(s.phase).toBe('task');
      return run;
    }
  }
  throw new Error(`the demo of ${step} did not end in ${seconds} s (phase ${s.phase})`);
}

/** Jumps to the player's turn of `step` (the demo is left out). */
function skipTo(s: TutorialScript, step: TutorialStep): void {
  const next = (s as unknown as { next(): void }).next.bind(s);
  while (s.step !== step || s.demo) next();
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
    stop(p);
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
    expect(s.demo).toBe(false);
    expect(s.target).not.toBeNull();
    expect(s.world.players.map((p) => p.name)).toEqual(['You']);
  });

  it.each([false, true])('shows each lesson, then the player can play it, to the end with the real rules (levels on: %s)', (levels) => {
    const s = newScript(levels);
    const cfg = s.world.config;
    const demos: Partial<Record<TutorialStep, DemoRun>> = {};
    const masses: Partial<Record<TutorialStep, number>> = {};
    const lesson = (brain: (p: Player) => void, seconds: number): void => {
      const step = s.step;
      demos[step] = watchDemo(s);
      play(s, brain, seconds);
      masses[step] = s.local?.mass ?? 0;
    };
    minWallGap = Infinity;
    play(s, (p) => s.target && steer(p, s.target.x, s.target.y), 10);
    expect(s.step).toBe('eat');

    lesson((p) => eatNearest(s, p), 30);
    expect(s.step).toBe('absorb');

    lesson((p) => {
      const snack = playerNamed(s, 'Snack');
      if (snack) steer(p, snack.x, snack.y);
      else stop(p);
    }, 40);
    expect(s.step).toBe('boost');

    // Hold boost and fly a circle around the place where the lesson started (the player's turn starts there too).
    const home = { x: s.local?.x ?? 0, y: s.local?.y ?? 0 };
    lesson((p) => {
      if (s.phase !== 'task') return stop(p);
      const a = Math.atan2(p.y - home.y, p.x - home.x) + 0.6;
      steer(p, home.x + Math.cos(a) * 300, home.y + Math.sin(a) * 300, true);
    }, 10);
    expect(s.step).toBe('escape');
    expect(playerNamed(s, 'Big')).toBeDefined();

    lesson((p) => {
      const big = playerNamed(s, 'Big');
      // Boost away until the lesson is done, then stop (like a player).
      if (big) steer(p, 2 * p.x - big.x, 2 * p.y - big.y, s.phase === 'task');
      if (s.phase !== 'task') stop(p);
    }, 20);
    expect(s.step).toBe('fire');
    expect(playerNamed(s, 'Giant')).toBeDefined();

    // Boost straight at Giant: the player catches fire on the way and burns it.
    lesson((p) => {
      const giant = playerNamed(s, 'Giant');
      if (giant && s.phase === 'task') steer(p, giant.x, giant.y, true);
      else stop(p);
    }, 15);
    expect(s.step).toBe('trap');
    expect(playerNamed(s, 'Snack')).toBeDefined();

    // Catch fire and fly around Snack: the loop traps it, and the blast breaks it.
    const traps: number[] = [];
    const blasts: number[] = [];
    lesson((p) => {
      circleTarget(s, p, s.target?.radius ?? 0);
      if (s.phase === 'info' && traps.length === 0) traps.push(s.world.time);
      if (s.phase === 'success' && blasts.length === 0) blasts.push(s.world.time);
    }, 30);
    expect(traps.length).toBe(1);
    expect(blasts.length).toBe(1);
    expect(playerNamed(s, 'Snack')).toBeUndefined();
    expect(s.step).toBe('push');

    lesson((p) => {
      stop(p);
      p.command.repulse = true;
    }, 10);
    if (levels) {
      expect(s.step).toBe('compress');
      // The heavy push rocks are gone: they would pull the player around.
      expect(s.world.entities.some((e) => isNeutral(e) && e.typeIndex === 3)).toBe(false);
      lesson((p) => eatNearest(s, p), 60);
      expect(s.local?.compressionLevel).toBeGreaterThanOrEqual(1);
    }
    expect(s.phase).toBe('finished');

    // Every demo got to its goal soon, and none gave a notice (for example "Caught!").
    expect(s.demoTimeouts).toBe(0);
    expect(Object.keys(demos)).toHaveLength(levels ? 8 : 7);
    for (const [step, run] of Object.entries(demos)) {
      expect(run.goal, step).toBeGreaterThan(0);
      expect(run.goal, step).toBeLessThan(6);
      expect(run.notices, step).toEqual([]);
    }
    // After the boost lesson the player still has mass to burn in the fire lessons (with room to spare).
    for (const before of ['boost', 'escape', 'fire'] as const) {
      expect(masses[before], before).toBeGreaterThan((cfg.mass.min + cfg.boost.minMassToStart) * 1.5);
    }
    // The lessons lead toward the open middle: the player does not end up at a wall.
    expect(minWallGap).toBeGreaterThan(800);
  });

  it.each([false, true])('gives the lessons with boost enough mass when a greedy player burns all of it (levels on: %s)', (levels) => {
    const s = newScript(levels);
    const cfg = s.world.config;
    const starts: Partial<Record<TutorialStep, number>> = {};
    const fired = new Set<TutorialStep>();
    let home: { x: number; y: number } | null = null;
    /**
     * A greedy player holds boost all the time: in the task, in the trap
     * countdown and in the "well done" pause (there it flies a circle). As
     * seen on a phone, it holds boost even longer than the pause: when the
     * next lesson starts, nothing is left above the minimum mass.
     */
    const greedy =
      (task: (p: Player) => void) =>
      (p: Player): void => {
        if (s.phase === 'task') {
          home = null;
          task(p);
        } else {
          home ??= { x: p.x, y: p.y };
          const a = Math.atan2(p.y - home.y, p.x - home.x) + 0.6;
          steer(p, home.x + Math.cos(a) * 300, home.y + Math.sin(a) * 300);
        }
        p.command.boost = true;
        if (s.phase === 'success') p.mass = cfg.mass.min;
        if (p.blazing) fired.add(s.step);
      };
    const lesson = (brain: (p: Player) => void, seconds: number): void => {
      const step = s.step;
      starts[step] = s.local?.mass ?? 0;
      const run = watchDemo(s);
      expect(run.goal, step).toBeGreaterThan(0);
      // The player's turn starts with the mass of the demo start.
      expect(s.local?.mass, step).toBe(starts[step]);
      play(s, brain, seconds);
    };
    play(s, (p) => s.target && steer(p, s.target.x, s.target.y), 10);
    lesson((p) => eatNearest(s, p), 30);
    lesson((p) => {
      const snack = playerNamed(s, 'Snack');
      if (snack) steer(p, snack.x, snack.y);
      else stop(p);
    }, 40);
    expect(s.step).toBe('boost');

    const center = { x: s.local?.x ?? 0, y: s.local?.y ?? 0 };
    lesson(
      greedy((p) => {
        const a = Math.atan2(p.y - center.y, p.x - center.x) + 0.6;
        steer(p, center.x + Math.cos(a) * 300, center.y + Math.sin(a) * 300);
      }),
      10,
    );
    expect(s.step).toBe('escape');
    lesson(
      greedy((p) => {
        const big = playerNamed(s, 'Big');
        if (big) steer(p, 2 * p.x - big.x, 2 * p.y - big.y);
      }),
      20,
    );
    expect(s.step).toBe('fire');
    lesson(
      greedy((p) => {
        const giant = playerNamed(s, 'Giant');
        if (giant) steer(p, giant.x, giant.y);
      }),
      15,
    );
    expect(s.step).toBe('trap');
    // Giant does not stay near the place of Snack: it could eat Snack in the demo.
    expect(playerNamed(s, 'Giant')).toBeUndefined();
    lesson(
      greedy((p) => circleTarget(s, p, s.target?.radius ?? 0)),
      30,
    );
    expect(s.step).toBe('push');
    lesson((p) => {
      stop(p);
      p.command.repulse = true;
    }, 10);
    if (levels) lesson((p) => eatNearest(s, p), 60);
    expect(s.phase).toBe('finished');

    // Every demo got to its goal, also after the greedy turns.
    expect(s.demoTimeouts).toBe(0);
    // The lessons with boost start with the practice mass at least; the others get no food.
    expect(starts.boost).toBeGreaterThanOrEqual(PRACTICE_MASS);
    for (const step of ['escape', 'fire', 'trap'] as const) expect(starts[step], step).toBe(PRACTICE_MASS);
    expect(starts.push).toBe(cfg.mass.min);
    // On its own turn the greedy player caught fire in the fire and trap lessons.
    expect(fired.has('fire')).toBe(true);
    expect(fired.has('trap')).toBe(true);
  });

  it('feeds a light slime to the practice mass before the demo starts and before Big comes', () => {
    const s = newScript();
    const cfg = s.world.config;
    skipTo(s, 'boost');
    const p = s.local;
    expect(p).toBeDefined();
    if (!p) return;
    p.mass = cfg.mass.min;
    s.world.drainEvents();
    (s as unknown as { next(): void }).next();
    expect(s.step).toBe('escape');
    expect(s.demo).toBe(true);
    expect(s.local?.mass).toBe(PRACTICE_MASS);
    expect(s.startMass).toBe(PRACTICE_MASS);
    // Big gets its mass from the fed slime.
    expect(playerNamed(s, 'Big')?.mass).toBe(PRACTICE_MASS * 4);
    // The slime eats food that comes in from around it: the eat effects carry the mass that it got.
    let eaten = 0;
    let pieces = 0;
    for (const e of s.world.drainEvents()) {
      if (e.type !== 'absorb' || e.absorberId !== s.localId) continue;
      expect(e.preyKind).toBe(Kind.Neutral);
      eaten += e.mass;
      pieces++;
    }
    expect(pieces).toBeGreaterThan(1);
    expect(eaten).toBeCloseTo(PRACTICE_MASS - cfg.mass.min, 6);
  });

  it('gives food again when the slime has no mass left to boost in the trap lesson', () => {
    const s = newScript();
    skipTo(s, 'trap');
    const p = s.local;
    expect(p).toBeDefined();
    if (!p) return;
    p.mass = s.world.config.mass.min;
    tick(s);
    expect(s.local?.mass).toBeGreaterThanOrEqual(PRACTICE_MASS);
    expect(s.phase).toBe('task');
  });

  it('puts the player back where the demo started, with the same mass and without the demo droplets', () => {
    const t = newScript();
    skipTo(t, 'absorb');
    // Heavy enough to boost, as after the absorb lesson.
    const heavy = t.local;
    if (heavy) heavy.mass = 260;
    (t as unknown as { next(): void }).next();
    expect(t.step).toBe('boost');
    expect(t.demo).toBe(true);
    const before = t.local;
    expect(before).toBeDefined();
    if (!before) return;
    const start = { x: before.x, y: before.y, mass: before.mass, color: before.color, id: t.localId };
    const run = watchDemo(t);
    expect(run.goal).toBeGreaterThan(0);
    const p = t.local;
    expect(p).toBeDefined();
    if (!p) return;
    // A new slime at the start of the demo, with the same mass and look, at rest.
    expect(t.localId).not.toBe(start.id);
    expect(p.x).toBeCloseTo(start.x, 6);
    expect(p.y).toBeCloseTo(start.y, 6);
    expect(p.mass).toBe(start.mass);
    expect(p.color).toBe(start.color);
    expect(p.boosting).toBe(false);
    expect(Math.hypot(p.vx, p.vy)).toBe(0);
    expect(t.startMass).toBe(start.mass);
    // The demo burned mass into droplets: they are gone.
    expect(t.world.entities.some((e) => isNeutral(e) && e.ownerId === start.id)).toBe(false);
    expect(t.world.players.map((x) => x.name)).toEqual(['You']);
  });

  it('does not let the player input change a demo, and the player plays after it', () => {
    const s = newScript();
    skipTo(s, 'eat');
    (s as unknown as { next(): void }).next();
    expect(s.step).toBe('absorb');
    expect(s.demo).toBe(true);
    const rewinds = s.rewinds;
    watchDemo(s);
    expect(s.rewinds).toBe(rewinds + 1);
    expect(s.demo).toBe(false);
    // A new Snack waits for the player.
    expect(playerNamed(s, 'Snack')).toBeDefined();
    expect(s.world.players).toHaveLength(2);
  });

  it('starts the player turn when the slime is caught in a demo, with no notice', () => {
    const s = newScript();
    skipTo(s, 'boost');
    (s as unknown as { next(): void }).next();
    expect(s.step).toBe('escape');
    expect(s.demo).toBe(true);
    const start = { x: s.local?.x ?? 0, y: s.local?.y ?? 0, mass: s.local?.mass ?? 0 };
    const big = playerNamed(s, 'Big');
    const p = s.local;
    expect(big && p).toBeTruthy();
    if (!big || !p) return;
    p.setPosition(big.x + 1, big.y);
    for (let i = 0; i < 10 && s.demo; i++) tick(s);
    expect(s.demo).toBe(false);
    expect(s.demoTimeouts).toBe(1);
    expect(s.notices).toEqual([]);
    expect(s.step).toBe('escape');
    expect(s.phase).toBe('task');
    const p2 = s.local;
    expect(p2?.mass).toBe(start.mass);
    // At the start of the demo (the food pulled it a little in the last tick).
    expect(Math.hypot((p2?.x ?? 0) - start.x, (p2?.y ?? 0) - start.y)).toBeLessThan(1);
    // Only one Big: a new one for the player's turn.
    expect(s.world.players.filter((x) => x.name === 'Big')).toHaveLength(1);
  });

  it('finishes the compress lesson when the player compressed before it', () => {
    const s = newScript(true);
    skipTo(s, 'compress');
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
    skipTo(s, 'escape');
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
    skipTo(s, 'fire');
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
    expect(s.stepCount).toBe(8);
    skipTo(s, 'push');
    (s as unknown as { next(): void }).next();
    expect(s.phase).toBe('finished');
  });

  it('gives a new Snack when the player hits it in the trap lesson', () => {
    const s = newScript();
    skipTo(s, 'trap');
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
    skipTo(s, 'escape');
    const id = s.localId;
    // An idle player is not caught in the first 2 s.
    for (let i = 0; i < Math.round(2 / s.world.dt); i++) tick(s);
    expect(s.localId).toBe(id);
  });
});
