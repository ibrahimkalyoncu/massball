import type { GameEvent } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import { Random } from '../core/Random';
import { World } from '../core/World';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { gravityRange, neutralRadius } from '../physics/MassModel';
import { t } from '../ui/i18n';

/** The lessons, in order. */
export const TUTORIAL_STEPS = ['move', 'eat', 'absorb', 'escape', 'fire', 'trap', 'push', 'compress'] as const;
export type TutorialStep = (typeof TUTORIAL_STEPS)[number];

/**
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

/** Seconds of the "well done" pause between steps. */
const SUCCESS_TIME = 1.5;
/** The trap lesson tells more after the blast: a longer pause. */
const TRAP_SUCCESS_TIME = 3.5;
/** The absorb step waits this long at most for the regroup. */
const INFO_TIME = 4.5;
/** Mass to eat in the eat step. */
const EAT_GOAL = 50;
/** Big waits this long before it chases, so the player can read the card. */
const BIG_WAIT = 2;
/** Room between the player and Giant in the fire lesson: enough to catch fire on the way. */
const FIRE_RUN_UP = 800;
/** Trap lesson: distance from the player to Snack, and the radius of the marked loop around Snack. */
const TRAP_DISTANCE = 520;
const TRAP_LOOP = 150;
/** Snack stays near its place in the trap lesson: its speed back to it. */
const TRAP_HOLD = 0.35;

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
 * The playable tutorial: eight short lessons in a practice arena, each with a
 * task that the player does with the real controls. It owns its own world,
 * drives the tutorial slimes (Snack, Big and Giant) and checks the tasks. It has no
 * DOM code; the overlay reads `step`, `phase` and `target`.
 */
export class TutorialScript {
  readonly world: World;
  localId = -1;
  stepIndex = 0;
  phase: TutorialPhase = 'task';
  target: TutorialTarget | null = null;
  /** Short messages for the HUD (for example "Caught! Try again"). */
  readonly notices: string[] = [];

  private readonly rng = new Random(99);
  private timer = 0;
  private startMass = 0;
  private snackId = -1;
  private bigId = -1;
  private giantId = -1;
  private giantMass = 0;
  /** Where Snack waits in the trap lesson. */
  private snackHome = { x: 0, y: 0 };
  /** A Big that gave up: it moves away and is removed when it is far. */
  private leavingId = -1;
  private bigWait = 0;
  private pushRocks: Neutral[] = [];
  private wanderAngle = 0;
  private outside = 0;

  constructor(cfg: GameConfig) {
    this.world = new World(cfg);
    const { width, height } = cfg.world;
    const cx = width / 2;
    const cy = height / 2;
    // Food everywhere except at the start, so the first lesson is clear.
    const types = cfg.neutrals.types;
    for (let i = 0; i < (types[FOOD_SMALL]?.count ?? 0); i++) this.spawnAway(FOOD_SMALL, cx, cy, 520);
    for (let i = 0; i < (types[FOOD]?.count ?? 0); i++) this.spawnAway(FOOD, cx, cy, 900);
    this.world.flush();
    this.localId = this.world.createPlayer(t('tut.you'), false, cfg.mass.initial, cx, cy).id;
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
    const p = this.local;
    this.driveLeaving();
    if (!p || this.phase === 'finished') return;

    if (this.phase === 'info' && this.step === 'absorb' && p.regroupTimer <= 0 && this.timer < INFO_TIME - 2.5) {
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

    switch (this.step) {
      case 'move':
        if (this.phase === 'task' && this.target && dist(p, this.target) < this.target.radius + p.radius * 0.5) this.succeed();
        break;
      case 'eat':
        if (this.phase === 'task' && p.mass >= this.startMass + EAT_GOAL) this.succeed();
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
    this.target = null;
  }

  // ------------------------------------------------------------------ steps

  private begin(): void {
    const p = this.local;
    this.phase = 'task';
    this.target = null;
    this.timer = 0;
    if (!p) return;
    this.startMass = p.mass;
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
      case 'escape':
        this.spawnBig(p);
        break;
      case 'fire':
        this.spawnGiant(p);
        break;
      case 'trap': {
        // Only one Snack (one can be left when the absorb lesson was skipped).
        const old = this.world.getPlayer(this.snackId);
        if (old) this.world.removePlayer(old);
        p.ringCooldown = 0;
        const at = this.ahead(p, -0.2, TRAP_DISTANCE);
        this.spawnSnack(p, at);
        this.snackHome = at;
        this.target = { x: at.x, y: at.y, radius: TRAP_LOOP };
        break;
      }
      case 'push': {
        p.repulseCooldown = 0;
        // Rocks close around the player, so the push is easy to see. They are
        // as heavy as the player: it cannot absorb them before it pushes.
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + 0.3;
          const d = p.radius + 70;
          const rock = this.world.spawnNeutral(p.x + Math.cos(a) * d, p.y + Math.sin(a) * d, BIG_ROCK);
          rock.mass = Math.max(rock.mass, p.mass);
          rock.radius = neutralRadius(rock.mass, this.world.config);
          this.pushRocks.push(rock);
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
    this.timer = this.step === 'trap' ? TRAP_SUCCESS_TIME : SUCCESS_TIME;
    this.target = null;
  }

  private next(): void {
    if (this.step === 'push') this.removeRocks();
    if (this.step === 'trap') {
      // A Snack that lived through the blast goes away.
      const snack = this.world.getPlayer(this.snackId);
      if (snack) this.world.removePlayer(snack);
      this.snackId = -1;
    }
    if (this.step === 'fire') {
      // Giant burns on and moves away. A Big that is still on its way out goes at once.
      const big = this.world.getPlayer(this.leavingId);
      if (big) this.world.removePlayer(big);
      this.leavingId = this.giantId;
      this.giantId = -1;
    }
    if (this.stepIndex >= this.stepCount - 1) {
      this.finish();
      return;
    }
    this.stepIndex++;
    this.begin();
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
        // Hit or eaten before the trap: a new Snack at the same place.
        this.spawnSnack(p, this.snackHome);
        this.notices.push(t('tut.trap.again'));
      }
      return;
    }
    if (victim.id !== this.localId) return;

    // Caught: start the lesson again a safe distance away, with the same mass.
    const mass = Math.max(this.world.config.mass.initial, this.startMass);
    const away = Math.atan2(victim.y - killer.y, victim.x - killer.x);
    const d = killer.gravityRange + killer.radius + 500;
    const { width, height } = this.world.config.world;
    const x = clamp(killer.x + Math.cos(away) * d, 300, width - 300);
    const y = clamp(killer.y + Math.sin(away) * d, 300, height - 300);
    const p = this.world.createPlayer(t('tut.you'), false, mass, x, y);
    // Same look as before, so the player knows it is still them.
    p.skin = victim.skin;
    p.color = victim.color;
    p.spawnProtection = this.world.config.spawn.protectionTime;
    this.localId = p.id;
    this.notices.push(t('tut.caught'));
    if (this.step === 'escape') {
      const big = this.world.getPlayer(this.bigId);
      if (big) this.world.removePlayer(big);
      this.bigId = -1;
      this.spawnBig(p);
      this.phase = 'task';
    }
    if (this.step === 'fire') {
      const giant = this.world.getPlayer(this.giantId);
      if (giant) this.world.removePlayer(giant);
      this.giantId = -1;
      this.spawnGiant(p);
      this.phase = 'task';
    }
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

  /** A Big that gave up moves away and is removed when it is far from the player. */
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
      this.world.removePlayer(big);
      this.leavingId = -1;
    }
  }

  /**
   * After the push lesson the heavy rocks would pull the player around (or
   * give a big jump in mass when they become food), so they go away.
   */
  private removeRocks(): void {
    for (const rock of this.pushRocks) {
      if (!rock.alive) continue;
      // No absorber: the renderer shrinks the rock away where it is.
      this.world.events.push({
        type: 'absorb',
        absorberId: -1,
        preyId: rock.id,
        preyKind: rock.kind,
        mass: rock.mass,
        x: rock.x,
        y: rock.y,
        preyRadius: rock.radius,
        preyColor: rock.color,
      });
      this.world.removeEntity(rock);
    }
    this.pushRocks.length = 0;
  }

  // ---------------------------------------------------------------- helpers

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

  private spawnAway(type: number, cx: number, cy: number, clear: number): void {
    const { width, height } = this.world.config.world;
    for (let tries = 0; tries < 8; tries++) {
      const x = this.rng.range(80, width - 80);
      const y = this.rng.range(80, height - 80);
      if ((x - cx) ** 2 + (y - cy) ** 2 < clear * clear) continue;
      this.world.spawnNeutral(x, y, type);
      return;
    }
  }
}

function dist(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
