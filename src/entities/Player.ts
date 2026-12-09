import { createCommand, type PlayerCommand } from '../input/PlayerCommand';
import { Entity, Kind } from './Entity';

/**
 * What a player did in its life. StatsSystem counts the most of it from the
 * events of each tick; core/Score turns it into the score at the death.
 */
export interface PlayerStats {
  spawnTime: number;
  maxMass: number;
  /** Players killed whole (absorbed, or crashed by fire). */
  kills: number;
  maxLevel: number;
  /** Best rank by points (1 = the king); 0 = not ranked yet. */
  bestRank: number;
  /** Seconds as the king (the player with the most points). */
  kingTime: number;
  /** Bites out of other players. */
  bites: number;
  /** Players set on fire. */
  burns: number;
  /** Fire hits that broke pieces off a player that lived on (a hit that kills is a kill). */
  crashes: number;
  /** Players killed by the blast of this player's fireball (also counted in `kills`). */
  ringKills: number;
  /** Players hurt by the blast of this player's fireball that lived on. */
  ringHits: number;
  /** Players trapped in this player's fireballs. */
  traps: number;
  /** Mass that the blasts of this player's fireballs broke off other players (the killed ones too). */
  ringDamage: number;
}

export function createStats(time: number, mass: number): PlayerStats {
  return { spawnTime: time, maxMass: mass, kills: 0, maxLevel: 0, bestRank: 0, kingTime: 0, bites: 0, burns: 0, crashes: 0, ringKills: 0, ringHits: 0, traps: 0, ringDamage: 0 };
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
  /** 0..1: how long the boost has run (BoostSystem). A long boost costs more. */
  boostStrain = 0;

  repulseCooldown = 0;

  /** Protection timers (seconds). */
  spawnProtection = 0;
  /** The shield after a push (CombatSystem.applyShields). */
  repulseProtection = 0;
  /**
   * Seconds this player, thrown by a push, gets no heat from speed. Meanwhile
   * it may fly up to `pushedMaxSpeed`, which grows with the pusher's power.
   */
  pushedTimer = 0;
  pushedMaxSpeed = 0;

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

  /** Fire mode (FireSystem): heat 0..1 from speed; at 1 the player blazes. */
  heat = 0;
  blazing = false;
  /**
   * True while the players that can absorb this one pull it harder than its
   * own thrust: only boost gets it out (GravitySystem, every tick).
   */
  trapped = false;
  /** Seconds this player still burns, and seconds until it can catch fire again. */
  burnTimer = 0;
  burnImmune = 0;
  /** Burned mass that is not yet released as an ember. */
  burnDebt = 0;
  /** Flame trail of a blazing player (FlameRingSystem): x, y, time triples, oldest first. */
  trail: number[] = [];
  /** Seconds until this player leaves a flame trail again after a flame ring. */
  ringCooldown = 0;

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
  /**
   * The match points: `banked` + the points of this life so far
   * (core/Score.liveScore). StatsSystem sets it every tick; online, the
   * server sends it (networking/RemoteWorld).
   */
  score = 0;
  /** The points of the earlier lives of this player in this match (systems/MatchSystem): `score` starts from them. */
  banked = 0;

  constructor(id: number, name: string, isBot: boolean, mass: number, time: number) {
    super(id, Kind.Player, mass, 0x8ef03c);
    this.name = name;
    this.isBot = isBot;
    this.stats = createStats(time, mass);
  }

  /** True while the pieces of a shatter are still out. */
  get regrouping(): boolean {
    return this.regroupTimer > 0;
  }

  /** True while the player is hard (stone mode). */
  get stone(): boolean {
    return this.stoneTimer > 0;
  }

  /** True while the player is on fire and loses mass. */
  get burning(): boolean {
    return this.burnTimer > 0;
  }

  /** True while the player cannot be absorbed. */
  get absorbProtected(): boolean {
    return (
      this.spawnProtection > 0 ||
      this.repulseProtection > 0 ||
      this.stoneTimer > 0 ||
      this.hitProtection > 0 ||
      this.blazing
    );
  }
}

export function isPlayer(e: Entity): e is Player {
  return e.kind === Kind.Player;
}
