import { describe, expect, it } from 'vitest';
import type { GameEvent } from '../src/core/Events';
import { createConfig } from '../src/core/GameConfig';
import { Kind } from '../src/entities/Entity';
import { isNeutral } from '../src/entities/Particle';
import type { Player } from '../src/entities/Player';
import { gravityRange } from '../src/physics/MassModel';
import { formFireball } from '../src/systems/FlameRingSystem';
import {
  FIRE_MAX_MASS,
  lessonMinMass,
  PRACTICE_MASS,
  SCENE_CLEAR,
  TUTORIAL_STEPS,
  TutorialScript,
  tutorialConfig,
  type TutorialStep,
} from '../src/tutorial/TutorialScript';

/** A tutorial with the real rules; `levels` turns the compression levels (and the compress lesson) on. */
function newScript(levels = false): TutorialScript {
  const cfg = createConfig();
  cfg.compression.enabled = levels;
  return new TutorialScript(tutorialConfig(cfg));
}

/** Smallest distance between the player and a world wall since the last reset. */
let minWallGap = Infinity;
/** The events of the last tick. */
let lastEvents: GameEvent[] = [];

/** One tick in the same order as the game: script, world, events. */
function tick(s: TutorialScript): void {
  s.update(s.world.dt);
  s.world.step();
  lastEvents = s.world.drainEvents();
  s.handleEvents(lastEvents);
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

/** What a demo did: seconds to its goal, seconds until the player's turn, the notices it gave, and what happened to Snack in the trap lesson. */
interface DemoRun {
  goal: number;
  total: number;
  notices: string[];
  /** The blast of the fireball broke Snack. */
  snackBlasted: boolean;
  /** Snack died before the blast (eaten or crashed by the slime). */
  snackLostEarly: boolean;
}

/** Checks the events of the last tick for the end of Snack in the trap lesson. */
function checkSnack(run: { snackBlasted: boolean; snackLostEarly: boolean }): void {
  const blast = lastEvents.find((e) => e.type === 'fireballBlast');
  if (blast?.type === 'fireballBlast' && blast.victims?.some((v) => v.name === 'Snack' && v.killed)) run.snackBlasted = true;
  else if (lastEvents.some((e) => e.type === 'playerKilled' && e.victimName === 'Snack')) run.snackLostEarly = true;
}

/**
 * Ticks through the demo of the current lesson, until the player's turn. The
 * "player" holds boost and pushes toward a wall all the time: the demo must
 * not care.
 */
function watchDemo(s: TutorialScript, seconds = 30): DemoRun {
  expect(s.demo).toBe(true);
  const step = s.step;
  const run: DemoRun = { goal: -1, total: -1, notices: [], snackBlasted: false, snackLostEarly: false };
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
    if (step === 'trap') checkSnack(run);
    if (run.goal < 0 && s.phase !== 'task') run.goal = i * s.world.dt;
    if (!s.demo) {
      run.total = i * s.world.dt;
      expect(s.step).toBe(step);
      expect(s.phase).toBe('task');
      return run;
    }
  }
  throw new Error(`the demo of ${step} did not end in ${seconds} s (phase ${s.phase})`);
}

function next(s: TutorialScript): void {
  (s as unknown as { next(): void }).next();
}

/** Jumps to the player's turn of `step` (the demo is left out). */
function skipTo(s: TutorialScript, step: TutorialStep): void {
  while (s.step !== step || s.demo) next(s);
}

/** Jumps to the demo of `step`; the slime has `mass` when the lesson starts. */
function jumpTo(s: TutorialScript, step: TutorialStep, mass: number): void {
  skipTo(s, TUTORIAL_STEPS[TUTORIAL_STEPS.indexOf(step) - 1]);
  const p = s.local;
  if (p) p.mass = mass;
  next(s);
  expect(s.step).toBe(step);
  expect(s.demo).toBe(true);
}

/** The slimes of each lesson, besides the player. */
const LESSON_SLIMES: Partial<Record<TutorialStep, string[]>> = { absorb: ['Snack'], escape: ['Big'], fire: ['Giant'], trap: ['Snack'] };

/**
 * Checks a fresh scene: the player's slime at the start point, at rest, with
 * nothing left from before, and only the objects of the lesson around it.
 */
function expectFreshScene(s: TutorialScript, look: { skin: number; color: number }): void {
  const step = s.step;
  const p = s.local;
  expect(p, step).toBeDefined();
  if (!p) return;
  expect([p.x, p.y], step).toEqual([s.start.x, s.start.y]);
  expect([p.vx, p.vy], step).toEqual([0, 0]);
  expect(p.boosting || p.blazing || p.burning, step).toBe(false);
  expect([p.heat, p.boostStrain, p.repulseCooldown, p.ringCooldown, p.burnImmune, p.trail.length], step).toEqual([0, 0, 0, 0, 0, 0]);
  expect([p.skin, p.color], step).toEqual([look.skin, look.color]);
  expect(s.phase, step).toBe('task');
  const w = s.world;
  expect(w.players.map((x) => x.name).sort(), step).toEqual(['You', ...(LESSON_SLIMES[step] ?? [])].sort());
  // No droplets, pieces or embers anywhere, no fireball, and no mass that comes back as droplets.
  expect(w.entities.filter((e) => isNeutral(e) && e.typeIndex < 0), step).toHaveLength(0);
  expect(w.fireballs, step).toHaveLength(0);
  expect(w.arenaMassPool, step).toBe(0);
  // Around the start only the objects of the lesson: food (type 0 and 1) and rocks (2 and 3).
  const count = [0, 0, 0, 0];
  for (const e of w.entities) {
    if (isNeutral(e) && Math.hypot(e.x - s.start.x, e.y - s.start.y) < SCENE_CLEAR) count[e.typeIndex]++;
  }
  const lesson: Partial<Record<TutorialStep, number[]>> = { eat: [24, 10, 0, 0], push: [0, 0, 0, 6], compress: [0, 14, 7, 0] };
  expect(count, step).toEqual(lesson[step] ?? [0, 0, 0, 0]);
  // Rocks of other lessons are not anywhere.
  expect(w.entities.filter((e) => isNeutral(e) && e.typeIndex >= 2).length, step).toBe(count[2] + count[3]);
}

/** Leaves a mess: a moving, burning slime away from the start, leftovers of all kinds, another slime and a fireball. */
function mess(s: TutorialScript): void {
  const w = s.world;
  const p = s.local;
  if (!p) return;
  const { x, y } = s.start;
  p.setPosition(x + 700, y - 400);
  p.vx = 400;
  p.vy = -300;
  p.blazing = true;
  p.heat = 1;
  p.boostStrain = 1;
  p.repulseCooldown = 5;
  p.ringCooldown = 3;
  p.burnTimer = 2;
  p.burnImmune = 2;
  w.spawnDroplet(x + 60, y, 0, 0, 5, p.id, 6, 0xffffff);
  w.spawnFragment(x - 60, y, 0, 0, 8, 6, p.id, 3, 0xffffff);
  w.spawnNeutral(x + 2000, y, 3);
  w.spawnNeutral(x - 90, y + 40, 2);
  w.spawnNeutral(x + 120, y - 30, 0);
  w.spawnNeutral(x - 300, y + 200, 1);
  w.createPlayer('Stray', true, 400, x + 300, y);
  w.arenaMassPool = 80;
  formFireball(w, p, [x - 100, y - 100, x + 100, y - 100, x + 100, y + 100, x - 100, y + 100]);
}

/**
 * A player who waits for the blast after the trap: it moves away from Snack
 * without boost and stops about 320 from it, like the demo.
 */
function waitForBlast(s: TutorialScript, p: Player): void {
  const snack = playerNamed(s, 'Snack');
  if (!snack) return stop(p);
  const d = Math.hypot(p.x - snack.x, p.y - snack.y) || 1;
  if (d > 320) return stop(p);
  steer(p, p.x + (p.x - snack.x) / d, p.y + (p.y - snack.y) / d);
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

/** The objects of the scene around the start point, the player and the target: names or types, places and masses. */
function layout(s: TutorialScript): string[] {
  const out: string[] = [];
  for (const e of s.world.entities) {
    if (Math.hypot(e.x - s.start.x, e.y - s.start.y) >= SCENE_CLEAR) continue;
    const name = e.kind === Kind.Player ? (e as Player).name : isNeutral(e) ? `type ${e.typeIndex}` : '?';
    out.push(`${name} ${e.x.toFixed(3)} ${e.y.toFixed(3)} ${e.mass.toFixed(3)}`);
  }
  const t = s.target;
  if (t) out.push(`target ${t.x.toFixed(3)} ${t.y.toFixed(3)} ${t.radius.toFixed(3)}`);
  return out.sort();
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

    // Catch fire and fly around Snack: the loop traps it. Then wait away from Snack: the blast breaks it.
    const traps: number[] = [];
    const blasts: number[] = [];
    const turn = { snackBlasted: false, snackLostEarly: false };
    lesson((p) => {
      checkSnack(turn);
      if (s.phase === 'info') waitForBlast(s, p);
      else circleTarget(s, p, s.target?.radius ?? 0);
      if (s.phase === 'info' && traps.length === 0) traps.push(s.world.time);
      if (s.phase === 'success' && blasts.length === 0) blasts.push(s.world.time);
    }, 30);
    expect(traps.length).toBe(1);
    expect(blasts.length).toBe(1);
    expect(turn).toEqual({ snackBlasted: true, snackLostEarly: false });
    expect(demos.trap?.snackBlasted).toBe(true);
    expect(demos.trap?.snackLostEarly).toBe(false);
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

  it('starts the player turn at the start of the demo, with the same mass and without the demo droplets', () => {
    const t = newScript();
    skipTo(t, 'absorb');
    // Heavy enough to boost, as after the absorb lesson.
    const heavy = t.local;
    if (heavy) heavy.mass = 260;
    next(t);
    expect(t.step).toBe('boost');
    expect(t.demo).toBe(true);
    const before = t.local;
    expect(before).toBeDefined();
    if (!before) return;
    const start = { x: before.x, y: before.y, mass: before.mass, color: before.color, id: t.localId };
    expect([start.x, start.y]).toEqual([t.start.x, t.start.y]);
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
    const scenes = s.scenes;
    watchDemo(s);
    expect(s.scenes).toBe(scenes + 1);
    expect(s.demo).toBe(false);
    // A new Snack waits for the player.
    expect(playerNamed(s, 'Snack')).toBeDefined();
    expect(s.world.players).toHaveLength(2);
  });

  it('plays the demo again once when the slime is caught in it, then the player plays, with no notice', () => {
    const s = newScript();
    skipTo(s, 'boost');
    next(s);
    expect(s.step).toBe('escape');
    expect(s.demo).toBe(true);
    const mass = s.local?.mass ?? 0;
    const scenes = s.scenes;
    const caught = (): void => {
      const big = playerNamed(s, 'Big');
      const p = s.local;
      expect(big && p).toBeTruthy();
      if (!big || !p) return;
      const id = s.localId;
      p.setPosition(big.x + 1, big.y);
      for (let i = 0; i < 10 && s.localId === id; i++) tick(s);
      expect(s.localId).not.toBe(id);
    };
    caught();
    // A new try of the demo, from a new scene.
    expect(s.demo).toBe(true);
    expect(s.demoTimeouts).toBe(1);
    expect(s.scenes).toBe(scenes + 1);
    caught();
    // The second miss: the player's turn.
    expect(s.demo).toBe(false);
    expect(s.demoTimeouts).toBe(2);
    expect(s.scenes).toBe(scenes + 2);
    expect(s.notices).toEqual([]);
    expect(s.step).toBe('escape');
    expect(s.phase).toBe('task');
    const p2 = s.local;
    expect(p2?.mass).toBe(mass);
    // At the start point (the tick after the new scene moved it a little at most).
    expect(Math.hypot((p2?.x ?? 0) - s.start.x, (p2?.y ?? 0) - s.start.y)).toBeLessThan(1);
    // Only one Big: a new one for the player's turn.
    expect(s.world.players.filter((x) => x.name === 'Big')).toHaveLength(1);
  });

  it('plays a demo that does not get to its goal in time again once, then the player plays', () => {
    const s = newScript();
    jumpTo(s, 'trap', 300);
    const scenes = s.scenes;
    const demo = s as unknown as { demoTime: number };
    demo.demoTime = 100;
    tick(s);
    expect(s.demo).toBe(true);
    expect(s.demoTimeouts).toBe(1);
    expect(s.scenes).toBe(scenes + 1);
    expect(s.local?.mass).toBe(300);
    expect(playerNamed(s, 'Snack')).toBeDefined();
    demo.demoTime = 100;
    tick(s);
    expect(s.demo).toBe(false);
    expect(s.demoTimeouts).toBe(2);
    expect(s.scenes).toBe(scenes + 2);
    expect(s.step).toBe('trap');
    expect(s.phase).toBe('task');
  });

  it('starts each lesson, each demo and each player turn from a fresh scene at the start point', () => {
    const s = newScript(true);
    const first = s.local;
    expect(first).toBeDefined();
    if (!first) return;
    const look = { skin: first.skin, color: first.color };
    expectFreshScene(s, look);
    let scenes = s.scenes;
    let count = 1;
    for (;;) {
      mess(s);
      next(s);
      if (s.phase === 'finished') break;
      expect(s.scenes).toBe(scenes + 1);
      scenes = s.scenes;
      expectFreshScene(s, look);
      count++;
    }
    // The move lesson, then a demo and a player turn for each of the other eight lessons.
    expect(count).toBe(17);
  });

  it('gives the demo and the player turn of each lesson the same scene', () => {
    const s = newScript(true);
    const scenes: { step: TutorialStep; demo: boolean; layout: string[] }[] = [];
    const script = s as unknown as { startScene(watch: boolean, mass?: number): void };
    const startScene = script.startScene.bind(s);
    script.startScene = (watch, mass) => {
      startScene(watch, mass);
      scenes.push({ step: s.step, demo: s.demo, layout: layout(s) });
    };
    while (s.phase !== 'finished') {
      if (s.demo) watchDemo(s);
      else next(s);
    }
    expect(s.demoTimeouts).toBe(0);
    for (const step of TUTORIAL_STEPS.slice(1)) {
      const both = scenes.filter((x) => x.step === step);
      expect(both.map((x) => x.demo), step).toEqual([true, false]);
      expect(both[0].layout.length, step).toBeGreaterThan(0);
      expect(both[1].layout, step).toEqual(both[0].layout);
    }
  });

  it.each(['eat', 'absorb', 'boost', 'escape', 'fire', 'trap', 'push', 'compress'] as const)(
    'plays the %s demo to its goal when the tutorial jumps to it with a light slime',
    (step) => {
      const s = newScript(step === 'compress');
      const cfg = s.world.config;
      jumpTo(s, step, cfg.mass.min);
      // The slime eats the mass that the lesson needs.
      expect(s.startMass).toBe(lessonMinMass(step, cfg));
      expect(s.local?.mass).toBe(s.startMass);
      const run = watchDemo(s);
      expect(run.goal).toBeGreaterThan(0);
      expect(run.goal).toBeLessThan(6);
      expect(run.notices).toEqual([]);
      expect(s.demoTimeouts).toBe(0);
      if (step === 'trap') {
        // During the countdown the demo waits away from Snack: the blast breaks Snack, nothing eats it before.
        expect(run.snackBlasted).toBe(true);
        expect(run.snackLostEarly).toBe(false);
      }
    },
  );

  it('starts a heavy slime in the fire and trap lessons with the most mass that they allow', () => {
    for (const step of ['fire', 'trap'] as const) {
      const s = newScript();
      jumpTo(s, step, 5000);
      expect(s.startMass, step).toBe(FIRE_MAX_MASS);
      expect(s.local?.mass, step).toBe(FIRE_MAX_MASS);
      // Giant can absorb a slime that touches it without fire: its ring is red.
      const giant = playerNamed(s, 'Giant');
      if (step === 'fire') expect(giant?.mass ?? 0).toBeGreaterThanOrEqual(FIRE_MAX_MASS * s.world.config.absorption.ratio);
      const run = watchDemo(s);
      expect(run.goal, step).toBeGreaterThan(0);
      expect(s.demoTimeouts, step).toBe(0);
    }
  });

  it('feeds the slime in a demo when it has no mass left to boost, and the demo gets to its goal', () => {
    const s = newScript();
    const cfg = s.world.config;
    jumpTo(s, 'fire', 300);
    // The demo boosts after its delay: then the mass is gone.
    for (let i = 0; i < 45; i++) tick(s);
    const p = s.local;
    expect(p?.boosting).toBe(true);
    if (!p) return;
    p.mass = cfg.mass.min;
    for (let i = 0; i < 5 && p.mass <= cfg.mass.min + cfg.boost.minMassToStart; i++) tick(s);
    expect(s.demo).toBe(true);
    expect(s.phase).toBe('task');
    expect(p.mass).toBeGreaterThan(PRACTICE_MASS * 0.95);
    const run = watchDemo(s);
    expect(run.goal).toBeGreaterThan(0);
    expect(s.demoTimeouts).toBe(0);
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
