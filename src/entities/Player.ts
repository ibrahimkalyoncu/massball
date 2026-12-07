import { createCommand, type PlayerCommand } from '../input/PlayerCommand';
import { Entity, Kind } from './Entity';

export interface PlayerStats {
  spawnTime: number;
  maxMass: number;
  kills: number;
  maxLevel: number;
}

/** A player body. Humans and bots use this same class and the same rules. */
export class Player extends Entity {
  name: string;
  readonly isBot: boolean;
  /** Index into SLIME_COLORS; `color` is that entry. Set when the player spawns. */
  skin = 0;

  command: PlayerCommand = createCommand();

  /** Sticky compression level (changes in CompressionSystem). */
  compressionLevel = 0;

  /** Last non-zero movement direction. Boost uses it when there is no input. */
  facingX = 1;
  facingY = 0;

  boosting = false;
  /** Consumed boost mass that is not yet released as a droplet. */
  boostDebt = 0;

  repulseCooldown = 0;

  /** Protection timers (seconds). */
  spawnProtection = 0;
  repulseProtection = 0;

  /**
   * Seconds until the pieces of the last shatter are back. While it runs the
   * player cannot absorb other players.
   */
  regroupTimer = 0;
  /** Mass just before the last shatter (0 = no shatter in progress). */
  shatterMass = 0;

  /** Seconds of stone mode that are left (StoneSystem). */
  stoneTimer = 0;
  /** Seconds this player cannot be absorbed after a stone broke it. */
  hitProtection = 0;

  /** Values the movement system computes once per tick. */
  maxSpeed = 0;
  drag = 0;
  /** Thrust acceleration without boost. The gravity limit for non-predators uses it. */
  thrustAccel = 0;
  /** Thrust acceleration with boost. The gravity limit uses it. */
  boostThrustAccel = 0;
  /** Drag for the current tick (boost changes it). */
  effectiveDrag = 0;

  stats: PlayerStats;

  constructor(id: number, name: string, isBot: boolean, mass: number, time: number) {
    super(id, Kind.Player, mass, 0x8ef03c);
    this.name = name;
    this.isBot = isBot;
    this.stats = { spawnTime: time, maxMass: mass, kills: 0, maxLevel: 0 };
  }

  /** True while the pieces of a shatter are still out. */
  get regrouping(): boolean {
    return this.regroupTimer > 0;
  }

  /** True while the player is hard (stone mode). */
  get stone(): boolean {
    return this.stoneTimer > 0;
  }

  /** True while the player cannot be absorbed. */
  get absorbProtected(): boolean {
    return this.spawnProtection > 0 || this.repulseProtection > 0 || this.stoneTimer > 0 || this.hitProtection > 0;
  }
}

export function isPlayer(e: Entity): e is Player {
  return e.kind === Kind.Player;
}
