import type { GameEvent } from '../core/Events';
import { Kind } from '../entities/Entity';

/** The sounds of the game. Sound.ts makes each one with the Web Audio API (only the burp is a recording). */
export type Cue =
  | 'eat'
  | 'bigEat'
  | 'gulp'
  | 'bite'
  | 'bitten'
  | 'death'
  | 'boost'
  | 'fireOn'
  | 'fireOff'
  | 'burn'
  | 'crash'
  | 'crashKill'
  | 'flameRing'
  | 'fuseTick'
  | 'blast'
  | 'shatter'
  | 'regroup'
  | 'levelUp'
  | 'push'
  | 'stoneOn'
  | 'stoneOff'
  | 'smash'
  | 'spawn';

export interface CueHit {
  cue: Cue;
  /** 0..1, before the master volume. */
  volume: number;
  /** Frequency multiplier: 2 is one octave higher. */
  pitch: number;
}

/** What one frame of events sounds and feels like. */
export interface FeedbackPlan {
  sounds: CueHit[];
  /** A navigator.vibrate pattern in ms, or null: no vibration. */
  vibrate: number | number[] | null;
}

/** Volume of what other players do on the screen: the local player's own sounds stay in front. */
export const OTHER_VOLUME = 0.3;

/** Vibration of the local player's events: short for good news, longer for hits. */
const HAPTICS: Partial<Record<Cue, number | number[]>> = {
  gulp: 35,
  bite: 30,
  bitten: [60, 40, 80],
  death: [70, 50, 140],
  fireOn: 20,
  burn: 25,
  crash: 30,
  crashKill: 55,
  flameRing: 25,
  fuseTick: 12,
  blast: [40, 30, 70],
  shatter: 60,
  levelUp: [25, 40, 25, 40, 50],
  push: 18,
  stoneOn: 30,
  smash: 30,
};

/** Received hits vibrate more than the hits the player gives. */
const HIT_HAPTICS: Partial<Record<Cue, number | number[]>> = {
  burn: 60,
  crash: 50,
  crashKill: [60, 40, 90],
  fuseTick: 35,
  smash: 50,
};

/** Small food that follows within this time raises the pitch one semitone (a pickup streak). */
const STREAK_TIME = 0.6;
const STREAK_MAX = 12;
/** A neutral body of at least this share of the local mass is a big bite. */
const BIG_BITE = 0.06;
/** Volume of the blast of another player's fireball on the screen: an explosion is loud. */
const BLAST_VOLUME = 0.55;

/** The local player view the planner needs. */
export interface LocalView {
  /** The local player id, or -1 (menu, spectating). */
  id: number;
  mass: number;
  /** True when a circle at (x, y) with radius r is on the screen. */
  visible: (x: number, y: number, r: number) => boolean;
}

/**
 * Turns the game events of a frame into sounds and a vibration. The local
 * player's events play at full volume and vibrate; what other players do
 * plays quietly, and only on the screen. Pure logic: Sound.ts plays the plan.
 */
export class FeedbackPlanner {
  private streak = 0;
  private lastEat = -Infinity;
  private readonly out: FeedbackPlan = { sounds: [], vibrate: null };
  private vibrateRank = 0;

  plan(events: readonly GameEvent[], local: LocalView, time: number): FeedbackPlan {
    const out = this.out;
    out.sounds.length = 0;
    out.vibrate = null;
    this.vibrateRank = 0;
    const id = local.id;
    for (const e of events) {
      switch (e.type) {
        case 'absorb': {
          // absorberId -1: nothing ate it, the tutorial only takes the object or slime away (no gulp).
          if (e.absorberId === id && id >= 0) {
            if (e.preyKind === Kind.Player) this.mine('gulp', 1, jitter(1));
            else if (e.mass >= local.mass * BIG_BITE) this.mine('bigEat', 0.8, jitter(1));
            else this.eat(time);
          } else if (e.preyKind === Kind.Player && e.absorberId >= 0 && e.preyId !== id && local.visible(e.x, e.y, e.preyRadius)) {
            this.other('gulp', jitter(0.85));
          }
          break;
        }
        case 'bite':
          if (e.playerId === id && id >= 0) this.mine('bite', 1, jitter(1));
          else if (e.targetId === id && id >= 0) this.mine('bitten', 1, 1);
          else if (local.visible(e.x, e.y, 0)) this.other('bite', jitter(0.85));
          break;
        case 'fire':
          if (e.playerId === id) this.mine(e.on ? 'fireOn' : 'fireOff', e.on ? 0.9 : 0.5, 1);
          else if (e.on && local.visible(e.x, e.y, 0)) this.other('fireOn', 1);
          break;
        case 'burn':
          if (e.playerId === id) this.mine('burn', 1, 1);
          else if (e.targetId === id) this.hit('burn', 1);
          else if (local.visible(e.x, e.y, 0)) this.other('burn', 1);
          break;
        case 'crash': {
          const cue: Cue = e.killed ? 'crashKill' : 'crash';
          if (e.playerId === id) this.mine(cue, 1, 1);
          else if (e.targetId === id) this.hit(cue, 1);
          else if (local.visible(e.x, e.y, 0)) this.other(cue, 1);
          break;
        }
        case 'flameRing':
          if (e.playerId === id) this.mine('flameRing', 1, 1);
          else if (local.visible(e.x, e.y, e.radius)) this.other('flameRing', 1);
          break;
        case 'fireball': {
          // A tick for each number of the countdown, a little higher each time.
          const pitch = 1 + 0.12 * Math.max(0, 3 - Math.ceil(e.left - 1e-3));
          if (id >= 0 && e.trapped.includes(id)) this.hit('fuseTick', 1, pitch);
          else if (e.playerId === id) this.mine('fuseTick', 0.8, pitch);
          else if (local.visible(e.x, e.y, e.radius)) this.other('fuseTick', pitch);
          break;
        }
        case 'fireballBlast':
          if (e.playerId === id) this.mine('blast', 1, 1);
          else if (local.visible(e.x, e.y, e.reach)) this.sound('blast', BLAST_VOLUME, 1);
          break;
        case 'shatter':
          if (e.playerId === id) this.mine('shatter', 0.6 + 0.4 * e.fraction, 1);
          else if (local.visible(e.x, e.y, 0)) this.other('shatter', 1);
          break;
        case 'regroup':
          if (e.playerId === id) this.mine('regroup', 0.7, 1);
          break;
        case 'compress':
          if (e.playerId === id) this.mine('levelUp', 1, 1);
          else if (local.visible(e.x, e.y, e.radius)) this.other('levelUp', 1);
          break;
        case 'repulse':
          if (e.playerId === id) this.mine('push', 1, 1);
          else if (local.visible(e.x, e.y, e.radius)) this.other('push', 1);
          break;
        case 'stone':
          if (e.playerId === id) this.mine(e.on ? 'stoneOn' : 'stoneOff', e.on ? 1 : 0.6, 1);
          break;
        case 'smash':
          if (e.playerId === id) this.mine('smash', 1, 1);
          else if (e.targetId === id) this.hit('smash', 1);
          else if (local.visible(e.x, e.y, 0)) this.other('smash', 1);
          break;
        case 'spawn':
          if (e.playerId === id) this.mine('spawn', 0.7, 1);
          break;
        default:
          break;
      }
    }
    return out;
  }

  /** The local player died: a fixed plan of its own, outside the events. */
  death(): FeedbackPlan {
    const out = this.out;
    out.sounds.length = 0;
    out.sounds.push({ cue: 'death', volume: 1, pitch: 1 });
    out.vibrate = HAPTICS.death ?? null;
    this.streak = 0;
    return out;
  }

  /** The local player starts a boost. */
  boost(): FeedbackPlan {
    const out = this.out;
    out.sounds.length = 0;
    out.sounds.push({ cue: 'boost', volume: 0.6, pitch: jitter(1) });
    out.vibrate = null;
    return out;
  }

  /** Small food: a quiet blip, one semitone higher for each bite of a quick series. */
  private eat(time: number): void {
    this.streak = time - this.lastEat <= STREAK_TIME ? Math.min(STREAK_MAX, this.streak + 1) : 0;
    this.lastEat = time;
    this.sound('eat', 0.55, Math.pow(2, this.streak / 12) * jitter(1, 0.02));
  }

  private mine(cue: Cue, volume: number, pitch: number): void {
    this.sound(cue, volume, pitch);
    this.vibe(HAPTICS[cue]);
  }

  private hit(cue: Cue, volume: number, pitch = 0.9): void {
    this.sound(cue, volume, pitch);
    this.vibe(HIT_HAPTICS[cue] ?? HAPTICS[cue]);
  }

  private other(cue: Cue, pitch: number): void {
    this.sound(cue, OTHER_VOLUME, pitch);
  }

  private sound(cue: Cue, volume: number, pitch: number): void {
    // One sound of each kind per frame: twenty bites in one frame are one bite louder.
    for (const s of this.out.sounds) {
      if (s.cue === cue) {
        s.volume = Math.min(1, Math.max(s.volume, volume) * 1.15);
        s.pitch = Math.max(s.pitch, pitch);
        return;
      }
    }
    this.out.sounds.push({ cue, volume, pitch });
  }

  /** One vibration per frame: the longest pattern wins. */
  private vibe(pattern: number | number[] | undefined): void {
    if (pattern === undefined) return;
    const rank = typeof pattern === 'number' ? pattern : pattern.reduce((a, b) => a + b, 0);
    if (rank > this.vibrateRank) {
      this.vibrateRank = rank;
      this.out.vibrate = pattern;
    }
  }
}

/** A small random change of pitch, so repeated sounds do not sound like a machine. */
function jitter(base: number, amount = 0.06): number {
  return base * (1 + (Math.random() * 2 - 1) * amount);
}
