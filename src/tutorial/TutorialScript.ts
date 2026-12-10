import type { GameEvent } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import { Random } from '../core/Random';
import { World } from '../core/World';
import { Kind } from '../entities/Entity';
import { isNeutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { gravityRange, neutralRadius } from '../physics/MassModel';
import { refreshPlayerDerived } from '../systems/CompressionSystem';
import { t } from '../ui/i18n';

/** The lessons, in order. */
export const TUTORIAL_STEPS = ['move', 'eat', 'absorb', 'boost', 'escape', 'fire', 'trap', 'push', 'compress'] as const;
export type TutorialStep = (typeof TUTORIAL_STEPS)[number];

/**
 * The lessons that the game shows first: it plays the lesson with the
 * player's own slime (a demo), then starts the same scene again and the
 * player does the same. The move lesson teaches the controls, so it has no demo.
 */
export const DEMO_STEPS: ReadonlySet<TutorialStep> = new Set(['eat', 'absorb', 'boost', 'escape', 'fire', 'trap', 'push', 'compress']);

/**
 * The lessons that need boost. Boost burns mass down to `mass.min`, and at
 * that mass the slime cannot boost and cannot catch fire. Push and compress
 * do not need boost.
 */
const BOOST_STEPS: ReadonlySet<TutorialStep> = new Set(['boost', 'escape', 'fire', 'trap']);

/**
 * Practice mass: a lesson with boost starts with at least this mass, and a
 * slime with no mass left to boost in such a lesson gets it again (the slime
 * eats food that comes to it). From 250 the slime can boost for about 5.7 s;
 * the longest demo (trap) uses about 2.5 s. After the eat and absorb lessons
 * a player has about 330, so only a player who burned the mass gets food.
 * Below `movement.fullSpeedMass` (400): the slime is not slower.
 */
export const PRACTICE_MASS = 250;
/**
 * The absorb lesson: the slime is this many times as heavy as it must be to
 * absorb Snack, so Snack can eat some food on its way and stay food.
 */
const ABSORB_MARGIN = 1.15;
/**
 * The most mass at the start of the fire and trap lessons. Giant has at most
 * 1,550 mass: from about 1,190 it cannot absorb the slime (its ring is not
 * red), and from about 2,000 the slime crashes it instead of burning it. In
 * the trap lesson the demo fails from about 1,200: the pull of the slime
 * moves Snack too much. A heavier slime starts these lessons with this mass.
 */
export const FIRE_MAX_MASS = 1000;

/**
 * The mass that a lesson needs at its start. A lighter slime eats the
 * missing mass when the lesson starts (the eat effect shows it). The move,
 * eat, push and compress lessons work from the minimum mass (the compress
 * demo gets to 400 in about 2.7 s from 100).
 */
export function lessonMinMass(step: TutorialStep, cfg: GameConfig): number {
  switch (step) {
    case 'absorb':
      // Snack has the minimum mass.
      return Math.ceil(cfg.mass.min * cfg.absorption.ratio * ABSORB_MARGIN);
    case 'boost':
    case 'escape':
    case 'fire':
    case 'trap':
      return Math.max(cfg.mass.min, PRACTICE_MASS);
    default:
      return cfg.mass.min;
  }
}

/** The most mass at the start of a lesson (Infinity: no limit). A heavier slime starts the lesson with this mass. */
export function lessonMaxMass(step: TutorialStep): number {
  return step === 'fire' || step === 'trap' ? FIRE_MAX_MASS : Infinity;
}

/** The most pieces of food that come to the slime when it gets mass. */
const FEED_PIECES = 16;
/** Angle between two food pieces of the feed spiral (golden angle). */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

/**
 * In a demo the same phases come, but the game plays (see `demo`).
 * - task: the player has something to do,
 * - info: the task is done and an explanation shows (absorb: wait for the regroup,
 *   trap: wait for the blast),
 * - success: a short "well done" before the next step,
 * - finished: all steps are done.
 */
export type TutorialPhase = 'task' | 'info' | 'success' | 'finished';

/** Where the player should go or look (world units). */
export interface TutorialTarget {
  x: number;
  y: number;
  radius: number;
}

/** Neutral type indices of the default config (food 1 and 10, rocks 50 and 200). */
const FOOD_SMALL = 0;
const FOOD = 1;
const ROCK = 2;
const BIG_ROCK = 3;

/**
 * Radius around the start point that each new scene clears of food: the
 * lessons take place in it (Giant of the fire lesson is about 900 away).
 */
export const SCENE_CLEAR = 1000;
/** Seconds of the "well done" pause between steps. */
const SUCCESS_TIME = 1.5;
/** The trap lesson tells more after the blast: a longer pause. */
const TRAP_SUCCESS_TIME = 3.5;
/** The absorb step waits this long at most for the regroup. */
const INFO_TIME = 4.5;
/** Mass to eat in the eat step. */
const EAT_GOAL = 50;
/** Seconds at the start of a demo with no move, so the player can read the card. */
const DEMO_DELAY = 1.2;
/** Seconds that the result of a demo stays before the player's turn. */
const DEMO_END_TIME = 1.4;
/** A demo that does not get to its goal in this time went wrong. */
const DEMO_MAX_TIME = 14;
/** A demo that went wrong plays again from a new scene this many times at most; then the player's turn starts. */
const DEMO_RETRIES = 1;
/** Boost lesson: seconds of boost, enough to burn a clear part of the mass. */
const BOOST_GOAL = 2;
/** Boost lesson: radius of the circle that the demo flies (it stays in view). */
const BOOST_CIRCLE = 320;
/** Each lesson starts its random numbers from this seed plus its index: each scene of a lesson gets the same layout. */
const LESSON_SEED = 99;
/** Big waits this long before it chases, so the player can read the card. */
const BIG_WAIT = 2;
/** Room between the player and Giant in the fire lesson: enough to catch fire on the way. */
const FIRE_RUN_UP = 800;
/** Trap lesson: distance from the player to Snack, and the radius of the marked loop around Snack. */
const TRAP_DISTANCE = 520;
const TRAP_LOOP = 150;
/** Snack stays near its place in the trap lesson: its speed back to it. */
const TRAP_HOLD = 0.35;
/** Trap demo: during the countdown the slime waits this far from Snack, so it does not touch Snack and the blast stays in view. */
const TRAP_WATCH = TRAP_LOOP + 170;

/**
 * A calm practice arena: a little food, no bots and no rocks. The lessons
 * place what they need. The arena size stays the same, so the walls look the
 * same as in the game.
 */
export function tutorialConfig(base: GameConfig): GameConfig {
  const cfg = structuredClone(base);
  const counts = [700, 40, 0, 0];
  cfg.neutrals.types.forEach((t, i) => {
    t.count = counts[i] ?? 0;
    t.respawnPerSecond = i === FOOD_SMALL ? 20 : 0;
  });
  cfg.bots.count = 0;
  cfg.decay.ratePerSecond = 0;
  cfg.stone.enabled = false;
  // The rocks of the push lesson close around the player: they must not be food.
  cfg.absorption.neutralRatio = cfg.absorption.ratio;
  // No bites: a caught player starts the lesson again, and Snack is absorbed whole.
  cfg.absorption.biteShare = 0;
  // The run lesson points at Big's red ring.
  cfg.render.otherRings = true;
  cfg.world.seed = 7;
  return cfg;
}

/**
 * The playable tutorial: nine short lessons in a practice arena, each with a
 * task that the player does with the real controls. Most lessons start with
 * a demo: the game plays the task with the player's slime, then the player
 * does it. Each lesson, each demo and each player's turn starts from a fresh
 * scene: the player's slime at rest at the start point, and only the objects
 * of the lesson around it. It owns its own world, drives the tutorial slimes
 * (Snack, Big and Giant) and checks the tasks. It has no DOM code; the
 * overlay reads `step`, `phase`, `demo`, `target` and `scenes`.
 */
export class TutorialScript {
  readonly world: World;
  /** Where the player's slime starts each scene: the middle of the world, with room on all sides. */
  readonly start: { x: number; y: number };
  localId = -1;
  stepIndex = 0;
  phase: TutorialPhase = 'task';
  target: TutorialTarget | null = null;
  /** Short messages for the HUD (for example "Caught! Try again"). */
  readonly notices: string[] = [];
  /** True while the game plays the lesson with the player's slime: the player watches. */
  demo = false;
  /**
   * Counts the scenes. When it changes, the overlay flashes the screen and
   * the game clears the effects of the scene before.
   */
  scenes = 0;
  /**
   * Demos that went wrong: no goal in time, the slime was caught, or it hit
   * Snack in the trap lesson. The tests check that it stays 0.
   */
  demoTimeouts = 0;
  /** The player's mass at the start of the lesson (the overlay shows the change). Each scene of the lesson starts with it. */
  startMass = 0;

  private rng = new Random(LESSON_SEED);
  private timer = 0;
  private demoTime = 0;
  /** Demos of this lesson that played again after they went wrong. */
  private demoRetries = 0;
  /** The compression level at the start of the lesson: each scene of the lesson keeps it. */
  private startLevel = 0;
  /** The look of the player's slime: each new slime gets the same, so the player knows it is still them. */
  private look: { skin: number; color: number } | null = null;
  /** The player's slime died, or the trap demo hit Snack: the next update starts the scene again. */
  private failed = false;
  /** Boost lesson: seconds of boost so far. */
  private boostTime = 0;
  private snackId = -1;
  private bigId = -1;
  private giantId = -1;
  private giantMass = 0;
  /** Where Snack waits in the trap lesson. */
  private snackHome = { x: 0, y: 0 };
  /** A Big that gave up: it moves away and is removed when it is far. */
  private leavingId = -1;
  private bigWait = 0;
  private wanderAngle = 0;
  private outside = 0;

  constructor(cfg: GameConfig) {
    this.world = new World(cfg);
    const { width, height } = cfg.world;
    this.start = { x: width / 2, y: height / 2 };
    // Food everywhere except around the start, where the lessons take place.
    const types = cfg.neutrals.types;
    for (let i = 0; i < (types[FOOD_SMALL]?.count ?? 0); i++) this.spawnAway(FOOD_SMALL, SCENE_CLEAR);
    for (let i = 0; i < (types[FOOD]?.count ?? 0); i++) this.spawnAway(FOOD, SCENE_CLEAR);
    this.world.flush();
    this.world.killListeners.push((victim, killer) => this.onKill(victim, killer));
    this.begin();
  }

  get step(): TutorialStep {
    return TUTORIAL_STEPS[Math.min(this.stepIndex, TUTORIAL_STEPS.length - 1)];
  }

  /** Number of lessons: without compression levels the compress lesson (the last) is left out. */
  get stepCount(): number {
    return this.world.config.compression.enabled ? TUTORIAL_STEPS.length : TUTORIAL_STEPS.length - 1;
  }

  get local(): Player | undefined {
    return this.world.getPlayer(this.localId);
  }

  /** Once per tick, before the world steps: drives the tutorial slimes and checks the task. */
  update(dt: number): void {
    this.driveLeaving();
    if (this.phase === 'finished') return;
    if (this.failed) {
      this.failed = false;
      this.startAgain();
    }
    const before = this.local;
    if (!before) return;

    if (this.phase === 'info' && this.step === 'absorb' && before.regroupTimer <= 0 && this.timer < INFO_TIME - 2.5) {
      // The bite was too slow to break anything: no regroup to wait for.
      this.timer = Math.min(this.timer, 0.3);
    }
    if (this.phase === 'success' || this.phase === 'info') {
      this.timer -= dt;
      if (this.timer <= 0) {
        if (this.phase === 'info') this.succeed();
        else this.next();
      }
    }
    if (this.demo) {
      this.demoTime += dt;
      if (this.phase === 'task' && this.demoTime > DEMO_MAX_TIME) this.demoFailed();
    }

    // A new scene above puts a new slime in the place of the old one.
    const p = this.local;
    if (!p) return;
    const cfg = this.world.config;
    // A slime that has no mass left to boost and no flame cannot do the lesson (in the demo too): food comes again.
    if (this.phase === 'task' && BOOST_STEPS.has(this.step) && !p.boosting && !p.blazing && p.mass <= cfg.mass.min + cfg.boost.minMassToStart) {
      this.feed(p, PRACTICE_MASS);
    }
    switch (this.step) {
      case 'move':
        if (this.phase === 'task' && this.target && dist(p, this.target) < this.target.radius + p.radius * 0.5) this.succeed();
        break;
      case 'eat':
        if (this.phase === 'task' && p.mass >= this.startMass + EAT_GOAL) this.succeed();
        break;
      case 'boost':
        if (this.phase === 'task' && p.boosting) {
          this.boostTime += dt;
          if (this.boostTime >= BOOST_GOAL) this.succeed();
        }
        break;
      case 'absorb':
        this.driveSnack(p);
        break;
      case 'escape':
        this.driveBig(p, dt);
        break;
      case 'trap':
        this.holdSnack();
        break;
      case 'fire': {
        const giant = this.world.getPlayer(this.giantId);
        if (giant && this.phase === 'task') {
          // Giant does not grow (food drifts into it): a bigger mass would compress it to a smaller target.
          if (giant.mass > this.giantMass && !giant.burning) {
            this.world.arenaMassPool += giant.mass - this.giantMass;
            giant.mass = this.giantMass;
          }
          this.target = { x: giant.x, y: giant.y, radius: giant.radius * 1.3 };
        }
        break;
      }
      case 'compress':
        // Also done when the player compressed before this lesson.
        if (this.phase === 'task' && p.compressionLevel >= 1) this.succeed();
        break;
      default:
        break;
    }
    if (this.demo) this.autopilot(p);
  }

  /** Events of the last ticks (the game drains them once per frame). */
  handleEvents(events: readonly GameEvent[]): void {
    for (const e of events) {
      if (this.phase === 'info' && this.step === 'absorb' && e.type === 'regroup' && e.playerId === this.localId) {
        this.timer = Math.min(this.timer, 0.6);
      }
      // The blast of the trap: a short look at it, then the success text.
      if (this.phase === 'info' && this.step === 'trap' && e.type === 'fireballBlast' && e.playerId === this.localId) {
        this.timer = Math.min(this.timer, 0.8);
      }
      if (this.phase !== 'task') continue;
      if (this.step === 'push' && e.type === 'repulse' && e.playerId === this.localId) this.succeed();
      if (this.step === 'fire' && e.type === 'burn' && e.playerId === this.localId && e.targetId === this.giantId) this.succeed();
      if (this.step === 'trap' && e.type === 'fireball' && e.formed && e.playerId === this.localId && e.trapped.includes(this.snackId)) {
        // Trapped: explain it during the countdown, then wait for the blast.
        this.phase = 'info';
        this.timer = this.world.config.fire.ring.fuse + INFO_TIME;
        this.target = null;
      }
    }
  }

  /** Ends the tutorial (skip). */
  finish(): void {
    this.phase = 'finished';
    this.demo = false;
    this.target = null;
  }

  // ------------------------------------------------------------------ steps

  /**
   * Starts the current lesson: its demo first (when it has one). The slime
   * keeps its mass from the lesson before, within the limits of this lesson.
   */
  private begin(): void {
    const cfg = this.world.config;
    const old = this.local;
    const mass = old ? old.mass : cfg.mass.initial;
    this.startLevel = old ? old.compressionLevel : 0;
    this.startMass = clamp(mass, lessonMinMass(this.step, cfg), lessonMaxMass(this.step));
    this.demoRetries = 0;
    this.startScene(DEMO_STEPS.has(this.step), Math.min(mass, this.startMass));
  }

  /**
   * A fresh scene of the current lesson: all of the scene before goes, the
   * player's slime starts at rest at the start point with `startMass`, and
   * the lesson objects come. The random numbers start from the seed of the
   * lesson, so each scene of a lesson (the demo, the player's turn, a new
   * try) is the same. `mass`: the mass of the new slime before it eats; when
   * it is lower than `startMass`, food comes and the slime eats the rest.
   * `watch`: the game plays the lesson (a demo).
   */
  private startScene(watch: boolean, mass = this.startMass): void {
    this.rng = new Random(LESSON_SEED + this.stepIndex);
    this.phase = 'task';
    this.target = null;
    this.timer = 0;
    this.boostTime = 0;
    this.demo = watch;
    this.demoTime = 0;
    this.failed = false;
    this.scenes++;
    const p = this.clearScene(mass);
    // Before Big and Giant come: they get their mass from the slime.
    this.feed(p, this.startMass);
    this.setUp(p);
  }

  /**
   * Removes everything of the scenes before: all slimes, the droplets,
   * pieces, embers, rocks and fireballs everywhere, and the food around the
   * start point (the calm food farther out stays). Their mass does not go to
   * the arena pool, so it does not come back as droplets. Events that the
   * game did not show yet go too: they belong to the scene before. Then it
   * makes the player's slime at the start point, at rest, with `mass`.
   */
  private clearScene(mass: number): Player {
    const w = this.world;
    for (const p of w.players) {
      p.boostDebt = 0;
      p.burnDebt = 0;
      w.discard(p);
    }
    this.snackId = -1;
    this.bigId = -1;
    this.giantId = -1;
    this.leavingId = -1;
    const { x, y } = this.start;
    const clear2 = SCENE_CLEAR * SCENE_CLEAR;
    for (const e of w.entities) {
      if (!isNeutral(e)) continue;
      const food = e.typeIndex === FOOD_SMALL || e.typeIndex === FOOD;
      if (!food || (e.x - x) ** 2 + (e.y - y) ** 2 < clear2) w.discard(e);
    }
    w.fireballs.length = 0;
    w.arenaMassPool = 0;
    w.events.length = 0;
    w.flush();
    const p = w.createPlayer(t('tut.you'), false, mass, x, y);
    if (this.look) {
      p.skin = this.look.skin;
      p.color = this.look.color;
    } else {
      this.look = { skin: p.skin, color: p.color };
    }
    p.compressionLevel = Math.max(p.compressionLevel, this.startLevel);
    refreshPlayerDerived(w, p);
    this.localId = p.id;
    return p;
  }

  /** Places the objects of the current lesson around the player's new slime. */
  private setUp(p: Player): void {
    switch (this.step) {
      case 'move': {
        const at = this.ahead(p, -0.32, 440);
        this.target = { x: at.x, y: at.y, radius: 46 };
        break;
      }
      case 'eat': {
        const { x: cx, y: cy } = this.ahead(p, 0.22, 370);
        for (let i = 0; i < 10; i++) this.spawnNear(FOOD, cx, cy, 130);
        for (let i = 0; i < 24; i++) this.spawnNear(FOOD_SMALL, cx, cy, 150);
        this.target = { x: cx, y: cy, radius: 150 };
        break;
      }
      case 'absorb':
        this.spawnSnack(p);
        break;
      case 'boost':
        // Free boosting: no target.
        break;
      case 'escape':
        this.spawnBig(p);
        break;
      case 'fire':
        this.spawnGiant(p);
        break;
      case 'trap': {
        const at = this.ahead(p, -0.2, TRAP_DISTANCE);
        this.spawnSnack(p, at);
        this.snackHome = at;
        this.target = { x: at.x, y: at.y, radius: TRAP_LOOP };
        break;
      }
      case 'push': {
        // Rocks close around the player, so the push is easy to see. They are
        // as heavy as the player: it cannot absorb them before it pushes.
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.3;
          const d = p.radius + 70;
          const rock = this.world.spawnNeutral(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, BIG_ROCK);
          rock.mass = Math.max(rock.mass, p.mass);
          rock.radius = neutralRadius(rock.mass, this.world.config);
        }
        break;
      }
      case 'compress': {
        const { x: cx, y: cy } = this.ahead(p, 0.16, 385);
        for (let i = 0; i < 7; i++) this.spawnNear(ROCK, cx, cy, 150);
        for (let i = 0; i < 14; i++) this.spawnNear(FOOD, cx, cy, 170);
        this.target = { x: cx, y: cy, radius: 170 };
        break;
      }
    }
  }

  private succeed(): void {
    this.phase = 'success';
    this.timer = this.demo ? DEMO_END_TIME : this.step === 'trap' ? TRAP_SUCCESS_TIME : SUCCESS_TIME;
    this.target = null;
  }

  private next(): void {
    if (this.demo) {
      // The end of the demo: the same scene again, and now the player plays.
      this.startScene(false);
      return;
    }
    if (this.stepIndex >= this.stepCount - 1) {
      this.finish();
      return;
    }
    this.stepIndex++;
    this.begin();
  }

  /** The slime died, or the trap demo hit Snack: the scene starts again. */
  private startAgain(): void {
    if (!this.demo) {
      // Caught: the lesson starts again, with the same mass.
      this.notices.push(t('tut.caught'));
      this.startScene(false);
    } else if (this.phase === 'task') {
      this.demoFailed();
    } else {
      // The demo got to its goal and went wrong after it: the player's turn. No notice.
      this.demoTimeouts++;
      this.startScene(false);
    }
  }

  /**
   * A demo did not get to its goal. A new scene starts and the demo plays
   * again; after `DEMO_RETRIES` new tries the player's turn starts. So a demo
   * never stops the tutorial.
   */
  private demoFailed(): void {
    this.demoTimeouts++;
    const again = this.demoRetries < DEMO_RETRIES;
    if (again) this.demoRetries++;
    this.startScene(again);
  }

  private onKill(victim: Player, killer: Player): void {
    if (victim.id === this.snackId && killer.id === this.localId && this.step !== 'trap') {
      this.snackId = -1;
      if (this.step === 'absorb' && this.phase === 'task') {
        if (this.world.config.shatter.enabled) {
          // Absorbing a player shatters the absorber: explain it, wait for the regroup.
          this.phase = 'info';
          this.timer = INFO_TIME;
          this.target = null;
        } else {
          this.succeed();
        }
      }
      return;
    }
    if (victim.id === this.snackId) {
      this.snackId = -1;
      const p = this.local;
      if (p && this.step === 'absorb' && this.phase === 'task') this.spawnSnack(p);
      if (p && this.step === 'trap' && this.phase === 'task') {
        // Hit or eaten before the trap. A demo must not make this mistake: it starts again.
        if (this.demo) {
          this.failed = true;
        } else {
          // A new Snack at the same place.
          this.spawnSnack(p, this.snackHome);
          this.notices.push(t('tut.trap.again'));
        }
      }
      return;
    }
    // The kill comes inside the world step: the next update starts the scene again.
    if (victim.id === this.localId) this.failed = true;
  }

  // ------------------------------------------------------------------ demos

  /**
   * The demo: the game plays the task with the player's slime, like a player
   * who follows the card. It waits a moment first, so the card can be read,
   * and stops when the task is done.
   */
  private autopilot(p: Player): void {
    const c = p.command;
    c.moveX = 0;
    c.moveY = 0;
    c.boost = false;
    c.repulse = false;
    if (this.step === 'trap' && this.phase === 'info') {
      this.watchBlast(p);
      return;
    }
    if (this.phase !== 'task' || this.demoTime < DEMO_DELAY) return;
    switch (this.step) {
      case 'eat':
      case 'compress':
        this.eatNearest(p);
        break;
      case 'absorb': {
        const snack = this.world.getPlayer(this.snackId);
        if (snack) steer(p, snack.x, snack.y);
        break;
      }
      case 'boost': {
        // A circle around the start: the trail of droplets shows the burned mass, and the slime stays in view.
        const s = this.start;
        const a = Math.atan2(p.y - s.y, p.x - s.x) + 0.6;
        steer(p, s.x + Math.cos(a) * BOOST_CIRCLE, s.y + Math.sin(a) * BOOST_CIRCLE, true);
        break;
      }
      case 'escape': {
        const big = this.world.getPlayer(this.bigId);
        if (big) steer(p, 2 * p.x - big.x, 2 * p.y - big.y, true);
        break;
      }
      case 'fire': {
        const giant = this.world.getPlayer(this.giantId);
        if (giant) steer(p, giant.x, giant.y, true);
        break;
      }
      case 'trap': {
        // Boost to catch fire, then fly around Snack on the marked loop.
        const zone = this.target;
        if (!zone) break;
        const a = Math.atan2(p.y - zone.y, p.x - zone.x) + 0.6;
        steer(p, zone.x + Math.cos(a) * zone.radius, zone.y + Math.sin(a) * zone.radius, true);
        break;
      }
      case 'push':
        c.repulse = true;
        break;
      default:
        break;
    }
  }

  /**
   * Trap demo, during the countdown: the slime moves away from Snack without
   * boost and waits `TRAP_WATCH` from it, so it does not eat Snack before the
   * blast, and the blast stays in view.
   */
  private watchBlast(p: Player): void {
    const snack = this.world.getPlayer(this.snackId);
    const from = snack ?? this.snackHome;
    let dx = p.x - from.x;
    let dy = p.y - from.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-6) {
      dx = 1;
      dy = 0;
    } else {
      dx /= d;
      dy /= d;
    }
    // Toward the point at the watch distance on the line from Snack; slower near it, so the slime stops there.
    const tx = from.x + dx * TRAP_WATCH - p.x;
    const ty = from.y + dy * TRAP_WATCH - p.y;
    const gap = Math.sqrt(tx * tx + ty * ty);
    if (gap < 1e-6) return;
    const k = Math.min(1, gap / 150) / gap;
    p.command.moveX = tx * k;
    p.command.moveY = ty * k;
  }

  /** Goes to the closest object that it can absorb in the marked area. */
  private eatNearest(p: Player): void {
    const zone = this.target;
    const ratio = this.world.config.absorption.ratio;
    let best = Infinity;
    let tx = zone ? zone.x : p.x;
    let ty = zone ? zone.y : p.y;
    for (const e of this.world.entities) {
      if (e.kind === Kind.Player || p.mass < e.mass * ratio) continue;
      if (zone && dist(e, zone) > zone.radius + 150) continue;
      const d = dist(e, p);
      if (d < best) {
        best = d;
        tx = e.x;
        ty = e.y;
      }
    }
    steer(p, tx, ty);
  }

  // ------------------------------------------------------- tutorial slimes

  /**
   * Snack: a lighter slime. In the absorb lesson it wanders and runs away
   * slowly, so it can be caught. In the trap lesson it waits at `at`.
   */
  private spawnSnack(p: Player, at = this.ahead(p, -0.1, 380)): void {
    const mass = this.world.config.mass.min;
    const s = this.world.createPlayer(t('tut.snack'), true, mass, at.x, at.y);
    this.snackId = s.id;
    this.wanderAngle = this.rng.angle();
  }

  /**
   * Trap lesson: Snack stays near its place (the player's pull and the food
   * move it), so the marked loop stays around it.
   */
  private holdSnack(): void {
    const s = this.world.getPlayer(this.snackId);
    if (!s) return;
    if (this.phase === 'task') this.target = { x: this.snackHome.x, y: this.snackHome.y, radius: TRAP_LOOP };
    const dx = this.snackHome.x - s.x;
    const dy = this.snackHome.y - s.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    const speed = d > 20 ? TRAP_HOLD : 0;
    s.command.moveX = d > 0 ? (dx / d) * speed : 0;
    s.command.moveY = d > 0 ? (dy / d) * speed : 0;
    s.command.boost = false;
  }

  private driveSnack(p: Player): void {
    const s = this.world.getPlayer(this.snackId);
    if (!s) return;
    this.target = { x: s.x, y: s.y, radius: s.radius * 1.5 };
    const dx = s.x - p.x;
    const dy = s.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    let mx: number;
    let my: number;
    if (d < 280) {
      // Runs away, but slower than the player.
      mx = (dx / d) * 0.5;
      my = (dy / d) * 0.5;
    } else {
      this.wanderAngle += this.rng.range(-0.15, 0.15);
      mx = Math.cos(this.wanderAngle) * 0.3;
      my = Math.sin(this.wanderAngle) * 0.3;
    }
    s.command.moveX = mx;
    s.command.moveY = my;
    s.command.boost = false;
  }

  /** Big: a heavy slime close by. Its ring is red: it can absorb the player. */
  private spawnBig(p: Player): void {
    const cfg = this.world.config;
    const mass = Math.max(600, p.mass * 4);
    // On the wall side, so the player runs toward the open middle.
    const a = this.openAngle(p) + Math.PI + this.rng.range(-0.6, 0.6);
    const big = this.world.createPlayer(t('tut.big'), true, mass, p.x, p.y);
    // Inside its range, so the ring is red and the pull is clear; boost gets the player out.
    const d = gravityRange(big.mass, big.compressionLevel, cfg) * 0.85 + big.radius + p.radius;
    big.setPosition(clamp(p.x + Math.cos(a) * d, 300, cfg.world.width - 300), clamp(p.y + Math.sin(a) * d, 300, cfg.world.height - 300));
    this.bigId = big.id;
    this.bigWait = BIG_WAIT;
    this.outside = 0;
  }

  private driveBig(p: Player, dt: number): void {
    const big = this.world.getPlayer(this.bigId);
    if (!big) return;
    const dx = p.x - big.x;
    const dy = p.y - big.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    this.bigWait -= dt;
    const speed = this.bigWait > 0 ? 0 : 0.75;
    big.command.moveX = (dx / d) * speed;
    big.command.moveY = (dy / d) * speed;
    big.command.boost = false;
    if (this.phase !== 'task') return;
    const free = d > big.gravityRange + big.radius + p.radius + 40;
    this.outside = free ? this.outside + dt : 0;
    if (this.outside >= 0.5) {
      this.leavingId = this.bigId;
      this.bigId = -1;
      this.succeed();
    }
  }

  /**
   * Giant: a heavy slime that does not move, with room in front of it for a
   * run-up. The player catches fire on the way and burns it.
   */
  private spawnGiant(p: Player): void {
    const cfg = this.world.config;
    // Heavy enough for a deep well (it pulls the player in), light enough to stay at level 1 (a big target).
    const mass = clamp(p.mass * 4.5, 1100, 1550);
    const giant = this.world.createPlayer(t('tut.giant'), true, mass, p.x, p.y);
    this.giantMass = mass;
    const at = this.ahead(p, 0.1, giant.radius + p.radius + FIRE_RUN_UP);
    giant.setPosition(clamp(at.x, 300, cfg.world.width - 300), clamp(at.y, 300, cfg.world.height - 300));
    this.giantId = giant.id;
    this.target = { x: giant.x, y: giant.y, radius: giant.radius * 1.3 };
  }

  /** A Big that gave up moves away during the "well done" pause and is removed when it is far from the player. */
  private driveLeaving(): void {
    const big = this.world.getPlayer(this.leavingId);
    if (!big) return;
    const p = this.local;
    const dx = p ? big.x - p.x : 1;
    const dy = p ? big.y - p.y : 0;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    big.command.moveX = dx / d;
    big.command.moveY = dy / d;
    if (d > 1600) {
      this.vanish(big);
      this.leavingId = -1;
    }
  }

  // ---------------------------------------------------------------- helpers

  /**
   * Removes a slime at once. Its mass does not go to the arena pool
   * (World.removePlayer), so it does not come back as food.
   */
  private vanish(p: Player | undefined): void {
    if (!p) return;
    p.boostDebt = 0;
    p.burnDebt = 0;
    this.world.removeEntity(p);
  }

  /**
   * Brings the player's mass up to `mass` at once. The mass must be there
   * when the scene starts (Big and Giant get their mass from it), so it is
   * not real food that the slime eats in the next ticks: the absorb events
   * of food pieces around the slime only show it (the pieces fly in, the
   * slime eats them with the eat sound and grows). The pieces are not in the
   * world.
   */
  private feed(p: Player, mass: number): void {
    const gain = mass - p.mass;
    if (gain <= 0) return;
    const cfg = this.world.config;
    p.mass = mass;
    refreshPlayerDerived(this.world, p);
    const food = cfg.neutrals.types[FOOD];
    const pieces = Math.max(1, Math.min(FEED_PIECES, Math.round(gain / (food?.mass ?? 10))));
    const each = gain / pieces;
    const radius = neutralRadius(each, cfg);
    const colors = food?.palette ?? [food?.color ?? 0xffffff];
    for (let i = 0; i < pieces; i++) {
      // A spiral on and around the slime. No random numbers: each scene of a lesson must get the same layout.
      const a = i * GOLDEN_ANGLE;
      const d = p.radius * 0.5 + (i / pieces) * (p.radius + 90);
      this.world.events.push({
        type: 'absorb',
        absorberId: p.id,
        preyId: -1,
        preyKind: Kind.Neutral,
        mass: each,
        x: p.x + Math.cos(a) * d,
        y: p.y + Math.sin(a) * d,
        preyRadius: radius,
        preyColor: colors[i % colors.length],
      });
    }
  }

  /** Angle from the player toward the middle of the world: the side with the most room. */
  private openAngle(p: Player): number {
    const { width, height } = this.world.config.world;
    const dx = width / 2 - p.x;
    const dy = height / 2 - p.y;
    return dx * dx + dy * dy < 1 ? 0 : Math.atan2(dy, dx);
  }

  /** A point `distance` from the player, toward the open side (turned by `turn` rad). */
  private ahead(p: Player, turn: number, distance: number): { x: number; y: number } {
    const a = this.openAngle(p) + turn;
    return { x: p.x + Math.cos(a) * distance, y: p.y + Math.sin(a) * distance };
  }

  private spawnNear(type: number, cx: number, cy: number, radius: number): void {
    const a = this.rng.angle();
    const r = Math.sqrt(this.rng.next()) * radius;
    this.world.spawnNeutral(cx + Math.cos(a) * r, cy + Math.sin(a) * r, type);
  }

  /** A neutral object at a random place that is at least `clear` from the start point. */
  private spawnAway(type: number, clear: number): void {
    const { width, height } = this.world.config.world;
    const { x: cx, y: cy } = this.start;
    for (let tries = 0; tries < 8; tries++) {
      const x = this.rng.range(80, width - 80);
      const y = this.rng.range(80, height - 80);
      if ((x - cx) ** 2 + (y - cy) ** 2 < clear * clear) continue;
      this.world.spawnNeutral(x, y, type);
      return;
    }
  }
}

/** Moves the player toward (x, y) at full input. */
function steer(p: Player, x: number, y: number, boost = false): void {
  const dx = x - p.x;
  const dy = y - p.y;
  const d = Math.sqrt(dx * dx + dy * dy) || 1;
  p.command.moveX = dx / d;
  p.command.moveY = dy / d;
  p.command.boost = boost;
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
