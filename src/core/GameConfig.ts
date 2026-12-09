/**
 * All gameplay and balance values live here.
 *
 * Every number is an initial, experimental value. Change them freely.
 * The simulation reads the config from `world.config`, so tests and the
 * benchmark can run with their own copies (see `createConfig`).
 */

import type { BotStyleId } from '../ai/BotStyles';

export interface NeutralTypeConfig {
  /** Mass of one object of this type. */
  mass: number;
  /** Number of objects of this type the spawner keeps in the arena. */
  count: number;
  /** How many objects of this type come back per second while below `count`. */
  respawnPerSecond: number;
  /** Color. */
  color: number;
  /** If set, each object gets one of these colors (by its id) instead of `color`. */
  palette?: readonly number[];
}

export interface GameConfig {
  world: {
    width: number;
    height: number;
    /** Acceleration (units/s² per unit of penetration) that pushes bodies back inside the arena. */
    wallStiffness: number;
    seed: number;
  };
  simulation: {
    /** Fixed simulation rate in Hz. */
    tickRate: number;
    /** Maximum simulation steps in one rendered frame (prevents a spiral of death). */
    maxStepsPerFrame: number;
    /** Spatial hash cell size in world units. */
    cellSize: number;
  };
  mass: {
    initial: number;
    min: number;
  };
  body: {
    /** Radius of a player with mass `mass.initial` and compression level 0. */
    playerBaseRadius: number;
    /** Neutral radius = neutralMinRadius + neutralRadiusScale * sqrt(mass). */
    neutralMinRadius: number;
    neutralRadiusScale: number;
  };
  gravity: {
    /** Gravitational constant (exaggerated, game units). */
    G: number;
    /** F = G * (m1 * m2)^exponent / (d² + softening²). */
    exponent: number;
    /** Base softening length in world units. */
    softening: number;
    /** The source radius is added (in quadrature) to the softening length. */
    softeningRadiusFactor: number;
    /** Interaction range at reference mass. */
    baseRange: number;
    rangeReferenceMass: number;
    /** range = baseRange * (mass / rangeReferenceMass)^rangeMassExponent */
    rangeMassExponent: number;
    /** Extra range factor per compression level (1 = no change). */
    rangeCompressionFactor: number;
    /** Fraction of the range (at the outer edge) over which gravity fades to zero. */
    edgeFadeFraction: number;
    /** Scale for neutral -> neutral attraction (keeps food from clumping too fast). */
    neutralMutualScale: number;
    /** Neutrals lighter than this do not act as gravity sources (performance knob; 0 = all). */
    minSourceMass: number;
    /**
     * Neutrals lighter than this pull players, but not other neutral objects.
     * Their pull on other neutrals is below ~2 units/s² and costs a lot of CPU
     * in dense clusters. Set it to 0 to compute every pair.
     */
    neutralSourceMinMassForNeutrals: number;
    /** Safety limit for the summed gravitational acceleration on a player. */
    maxPlayerAccel: number;
    /**
     * The summed gravity on a player never exceeds this fraction of its boost
     * thrust, so boost can always escape a gravity well (if the player has mass to burn).
     */
    boostEscapeFraction: number;
    /**
     * While a player boosts, all gravity on it is multiplied by this value, so
     * boost pulls it out of a well at once: even at contact with a giant it
     * moves away at about 70% of its boost speed, faster than the giant
     * moves. Fire mode (no gravity at all, see fire.wellHeatTime) stays the
     * stronger escape. 1 = boost gets no help.
     */
    boostGravityScale: number;
    /**
     * Pull of one predator (a player that can absorb the target), as a fraction
     * of the target's boost thrust, when the two bodies touch.
     */
    predatorPullAtContact: number;
    /**
     * The predator pull limit falls with distance:
     *   limit = predatorPullAtContact * (1 - u)^predatorPullExponent * boost thrust
     * where u goes from 0 (bodies touch) to 1 (edge of the predator's range).
     * Close to a predator you need boost; farther out normal thrust escapes.
     */
    predatorPullExponent: number;
    /**
     * A predator only a little heavier than its prey has a shallow well: its
     * pull limit is `predatorPullMinShare` of the full limit at the absorption
     * ratio and grows to the full limit at mass ratio `predatorPullFullRatio`.
     * (predatorPullFullRatio <= absorption.ratio: always the full limit.)
     */
    predatorPullMinShare: number;
    predatorPullFullRatio: number;
    /** Limit for the summed gravitational acceleration on a neutral object. */
    maxNeutralAccel: number;
    /**
     * A source that cannot absorb a player can pull it with at most this fraction
     * of the player's own thrust acceleration. Only predators can trap you.
     */
    nonPredatorPullFactor: number;
  };
  compression: {
    /**
     * False: no levels. The player grows as it eats: radius = base *
     * (mass / initial)^smoothRadiusExponent, and the gravity range and
     * strength grow with the mass as if the level were a fraction
     * (log of mass / initial to base `ratio`).
     */
    enabled: boolean;
    smoothRadiusExponent: number;
    /** Mass ratio between compression thresholds. */
    ratio: number;
    /**
     * Density multiplier per level. Radius = base * sqrt(mass / (initial * density^level)).
     * Equal to `ratio` (4) means the radius resets to the base radius at every level.
     * Smaller values keep a slow long-term growth so big players stay visible.
     */
    densityFactorPerLevel: number;
    /** Outgoing gravity multiplier per level: factor^level. */
    gravityFactorPerLevel: number;
    /** The level drops again only if mass falls below threshold(level) * this value. */
    decompressHysteresis: number;
  };
  movement: {
    /** Top speed (units/s) up to fullSpeedMass. */
    baseSpeed: number;
    /** Players keep the full speed up to this mass. */
    fullSpeedMass: number;
    /** Above fullSpeedMass: speed = baseSpeed * (fullSpeedMass / mass)^speedExponent */
    speedExponent: number;
    /** Linear drag (1/s) at initial mass. Sets responsiveness: thrust accel = speed * drag. */
    drag: number;
    /** drag = drag * (initial / mass)^dragMassExponent (heavier = less maneuverable). */
    dragMassExponent: number;
    neutralDrag: number;
    neutralMaxSpeed: number;
    playerMaxSpeed: number;
  };
  boost: {
    speedMultiplier: number;
    /** Extra responsiveness while boosting. */
    dragMultiplier: number;
    /** Fraction of own mass consumed per second when the boost starts. */
    massConsumptionPerSecond: number;
    /**
     * A long boost costs more: the share rises to maxConsumptionPerSecond
     * after strainTime s of boost, and goes back down in recoverTime s
     * without boost. Short boosts stay cheap; a long one costs more than the
     * food that the player collects on the way.
     */
    maxConsumptionPerSecond: number;
    strainTime: number;
    recoverTime: number;
    /** Boost needs at least this much mass above the minimum to start. */
    minMassToStart: number;
    /** Consumed mass is released as droplets of at least this mass. */
    minDropletMass: number;
    dropletEjectSpeed: number;
    /**
     * For this long the emitter and its droplets do not attract each other and
     * the emitter cannot absorb them, so a boost trail is not re-absorbed.
     */
    ownerImmuneTime: number;
  };
  absorption: {
    /** Absorber mass must be >= prey mass * ratio (players, and shatter pieces of other players). */
    ratio: number;
    /**
     * The same rule for neutral objects (food, rocks, droplets). 0 = a player
     * absorbs a neutral object of any size.
     */
    neutralRatio: number;
    /** Neutral prey is absorbed when distance < absorberRadius + preyRadius * factor. */
    neutralContactFactor: number;
    /** Player prey is absorbed when distance < max(rA, rB) - min(rA, rB) * factor. */
    playerOverlapFactor: number;
    /**
     * Bites: a player that catches a lighter player takes `biteShare` of its
     * mass instead of all of it, when the prey keeps at least the minimum
     * mass. The prey is thrown away at `biteThrow` units/s and nobody can
     * absorb it for `biteProtection` s. A prey that would drop below the
     * minimum mass is absorbed whole: it dies. 0 = off (always whole).
     */
    biteShare: number;
    biteThrow: number;
    biteProtection: number;
  };
  collision: {
    /** Fraction of the overlap removed per tick for bodies that cannot absorb each other. */
    stiffness: number;
    restitution: number;
    /** Neutral objects at least this heavy collide with other neutral objects (no stacking). */
    heavyNeutralMass: number;
  };
  decay: {
    /** Mass above this value slowly decays. */
    startMass: number;
    /** Fraction of the mass above startMass lost per second. */
    ratePerSecond: number;
    /** Decayed mass is returned to the arena in droplets of this size. */
    dropletMass: number;
  };
  shatter: {
    /** Off = absorbing a player never shatters the absorber. */
    enabled: boolean;
    /**
     * Impact strength needed for a catastrophic disruption (Q*, units²/s²).
     * When a player absorbs another player, the merged body breaks:
     *   Q = 0.5 * mu * v² / (m1 + m2)     (mu = m1 * m2 / (m1 + m2), v = closing speed)
     *   broken fraction = 0.5 * Q / Q*   (simplified planetary collision law)
     * Lower = shatters more easily.
     */
    criticalSpecificEnergy: number;
    /** The broken fraction never exceeds this value. */
    maxFraction: number;
    /** Smaller breaks are ignored (no shatter, no regroup time). */
    minBrokenMass: number;
    /** Time until all surviving pieces are back. The player cannot absorb players meanwhile. */
    regroupTime: number;
    minPieces: number;
    maxPieces: number;
    /** Each piece has this fraction of the mass of the previous one (a few big ones, many small ones). */
    pieceRatio: number;
    /** Pieces lighter than this are sprayed as droplets instead. */
    minPieceMass: number;
    /** Share of the broken mass that sprays out as small droplets (food for everyone). */
    sprayFraction: number;
    sprayDropletMass: number;
    maxSprayDroplets: number;
    /** Base scatter speed of the pieces (units/s), plus this factor of the impact speed. */
    scatterSpeed: number;
    scatterImpactFactor: number;
    /** Pieces fly free this long before they start to return. */
    flyOutTime: number;
    /** Return speed (units/s, relative to the owner) and steering rate (1/s) at the end. */
    returnSpeed: number;
    returnSteer: number;
    /** The owner absorbs a piece it touches after this delay (seconds). */
    rejoinDelay: number;
  };
  repulsion: {
    cooldown: number;
    /** Effect radius = radius + own body radius. */
    radius: number;
    /** Velocity change at the center of the wave (units/s). */
    impulse: number;
    /** Fraction of the push the player feels as recoil from heavier bodies. */
    recoil: number;
    /**
     * Heavier players push harder and farther: power = (mass / massScaleRef)
     * ^ massScaleExponent, from 1 to massScaleMax. The impulse grows with the
     * power, the reach (`radius`) and the shield gap with its square root.
     */
    massScaleRef: number;
    massScaleExponent: number;
    massScaleMax: number;
    /**
     * Seconds of the shield after a push: nobody can absorb, burn or crash the
     * player, and no other player can come into the shield ring.
     */
    protectionTime: number;
    /** Off: the protection only stops absorption (no ring, fire still burns). */
    shield: boolean;
    /** Shield ring radius = own body radius + shieldGap × √power. */
    shieldGap: number;
    /** Restitution of a player that hits a shield ring (0: it stops at the ring). */
    shieldBounce: number;
    /** Seconds a pushed player gets no heat from speed: a push does not set it on fire. */
    pushNoHeatTime: number;
  };
  /**
   * Stone mode: a player that takes a stone item is hard for a while. It is
   * faster, nobody can absorb it, it does not shatter when it absorbs, and a
   * hit on a body it cannot absorb breaks pieces off that body.
   */
  stone: {
    /** Off: no stone items in the arena (the rest of the stone rules then never start). */
    enabled: boolean;
    /** Stone items in the arena at the same time. */
    itemCount: number;
    /** Seconds until a taken item appears again at another place. */
    respawnDelay: number;
    /** Pickup radius of an item. */
    itemRadius: number;
    /** Seconds of stone mode per item. Another item adds time, up to maxTime. */
    duration: number;
    maxTime: number;
    /** Top speed multiplier while stone. */
    speedMultiplier: number;
    /**
     * Impact energy per unit of target mass that breaks the whole target:
     * broken share = 0.5 * v² * ms / (ms + mt) / criticalEnergy.
     */
    criticalEnergy: number;
    /**
     * Lower limit of the stone's mass share ms / (ms + mt) in that formula, so a
     * small stone still breaks a giant (0 = the plain formula).
     */
    minMassShare: number;
    /**
     * True: the pieces a stone breaks off a player are free food and do not
     * come back to it; the owner can take them only after `freePieceImmune` s.
     * False: the player shatters as usual and its pieces return.
     */
    freePieces: boolean;
    freePieceImmune: number;
    /** Hits slower than this (closing speed along the contact normal) break nothing. */
    minHitSpeed: number;
    /** Seconds a player that a stone broke cannot be absorbed, so a hit never kills at once. */
    hitProtection: number;
    /** Neutral objects at least this heavy break when a stone hits them. */
    minBreakMass: number;
    /** Mass of one food piece of a broken neutral object, and the most pieces of one hit. */
    pieceMass: number;
    maxPieces: number;
    /** Scatter speed of the pieces of a broken neutral object. */
    pieceSpeed: number;
  };
  /**
   * Fire mode: a player that moves faster than `igniteSpeed` heats up and
   * catches fire. The speed is absolute, so light players reach it with boost
   * and heavy (slow) players only seldom. Nobody can absorb a blazing player,
   * and it sets the players it touches but cannot absorb on fire.
   */
  fire: {
    enabled: boolean;
    /** Speed (units/s) above which a player heats up. */
    igniteSpeed: number;
    /**
     * Seconds until the player catches fire at igniteSpeed + heatSpread or
     * faster. Closer to igniteSpeed it heats up more slowly, so a heavy player
     * whose boost only just passes the speed takes long.
     */
    heatUpTime: number;
    heatSpread: number;
    /** Seconds below igniteSpeed until the heat is gone, while the player is not on fire yet. */
    coolDownTime: number;
    /**
     * A trapped player (players that can absorb it pull it harder than its
     * own thrust) that boosts heats up at any speed and catches fire after
     * this many seconds (with speed on top it goes faster). Boost lights the
     * escape. Infinity = off.
     */
    wellHeatTime: number;
    /**
     * Seconds of boost until a player catches fire, the same for every mass
     * and speed (the speed does not count while it boosts). 0 = off: then
     * boost heats only with the speed (igniteSpeed, wellHeatTime).
     */
    boostIgniteTime: number;
    /** True: while a blazing player holds boost, its flame does not burn down. */
    boostKeepsFlame: boolean;
    /**
     * Seconds a blazing player stays on fire after it slows down below
     * igniteSpeed: the flame burns down from full heat. Speed fills it again.
     */
    burnOutTime: number;
    /** Seconds a touched player burns. */
    burnTime: number;
    /** Share of its mass a burning player loses per second, as embers. */
    burnRate: number;
    /** After it burned, a player cannot catch fire again for this long. */
    burnImmuneTime: number;
    /** Embers: smallest mass, and the most per second (bigger bodies release bigger embers). */
    emberMass: number;
    maxEmbersPerSecond: number;
    /**
     * Ember speed: emberSpeed + emberRangeSpeed * gravity range of the burning
     * body, so the embers of a giant land outside its gravity well.
     */
    emberSpeed: number;
    emberRangeSpeed: number;
    /**
     * Seconds the burning player neither pulls nor absorbs its own embers.
     * Everyone else can eat them at once.
     */
    emberImmune: number;
    emberColor: number;
    /** A blazing player flies straight: no gravity pulls it. */
    ignoreGravity: boolean;
    /**
     * When a blazing player hits a player that it cannot absorb, this share
     * of the target breaks off at once (then the target burns).
     */
    crashShare: number;
    /**
     * Mass of one crash piece, and the fewest and most pieces of one crash. A
     * lighter player that a blazing player hits breaks into pieces (it dies).
     */
    crashPieceMass: number;
    crashMinPieces: number;
    crashMaxPieces: number;
    /** Scatter speed of the crash pieces (plus a share of the impact speed). */
    crashPieceSpeed: number;
    /**
     * Pieces and embers lighter than this burn away in sparks: their mass goes
     * back to the arena (SpawnSystem), not to food on the spot.
     */
    dustMass: number;
    /**
     * Flame ring: a blazing player leaves a flame trail. When it crosses its
     * own trail, the closed loop becomes a fireball: a circle with the area of
     * the loop. The players inside cannot leave it, and after `fuse` s it
     * explodes. The blast takes a share of the mass of each player in reach
     * (more for a big fireball, less with the distance); a lighter player
     * inside breaks into pieces (it dies). The food inside flies out and big
     * objects break. The pieces of the players fly to the owner of the ring.
     */
    ring: {
      enabled: boolean;
      /** Seconds a trail point stays. */
      trailTime: number;
      /** Smallest distance between two trail points. */
      pointStep: number;
      /** The loop must hold at least the area of a circle with this radius. */
      minRadius: number;
      /**
       * A near miss closes the loop too: the player passes within its body
       * radius plus this distance of its trail. 0 or less: only a crossing.
       */
      closeReach: number;
      /**
       * Seconds from the closed loop to the explosion: the fireball counts
       * down. 0: it explodes at once (with `blastReach` 1 and one share for
       * all sizes, this is the flame ring before the fireball).
       */
      fuse: number;
      /** The blast reaches this many fireball radii from the center. */
      blastReach: number;
      /**
       * Share of its mass that a player inside the fireball loses at the
       * explosion: `smallShare` for a fireball of `minRadius`, then more in a
       * straight line up to `bigShare` for a fireball of `bigRadius` or more.
       * Outside the fireball the share falls with the square of the distance
       * left to the blast edge, to 0 at `blastReach`.
       */
      smallShare: number;
      bigShare: number;
      bigRadius: number;
      /** Speed (units/s) the blast gives the bodies inside, outward from the center. */
      blastSpeed: number;
      /** The pieces of the players inside pop out at this share of `blastSpeed`. */
      piecePop: number;
      /** Then they fly to the owner of the ring: after `seekDelay` s, at full steering `seekRamp` s later, for at most `seekTime` s. */
      seekDelay: number;
      seekRamp: number;
      seekTime: number;
      /** Top speed (units/s, relative to the owner) and steering rate (1/s) of the pieces that fly to the owner. */
      seekSpeed: number;
      seekSteer: number;
      /** Seconds after a ring before the player leaves a trail again. */
      cooldown: number;
    };
  };
  spawn: {
    protectionTime: number;
    candidateCount: number;
    /** Wanted clearance between a spawn point and the gravity range of a dangerous player. */
    safeMargin: number;
  };
  neutrals: {
    types: NeutralTypeConfig[];
    /** Hard cap on all neutral objects (natural + droplets). */
    maxEntities: number;
    /** Color of the droplets that have no owner (mass that decay put back into the arena). */
    dropletColor: number;
  };
  bots: {
    count: number;
    respawnDelayMin: number;
    respawnDelayMax: number;
    thinkInterval: number;
    /**
     * Share of each bot style (src/ai/BotStyles.ts) among the bots. Only
     * `classic: 1` gives the bots from before the styles.
     */
    styles: Partial<Record<BotStyleId, number>>;
  };
  camera: {
    /** Visible half-height (world units) at initial mass. */
    baseHalfHeight: number;
    /** halfHeight = base * (mass / initial)^massExponent */
    massExponent: number;
    followSharpness: number;
    zoomSharpness: number;
  };
  render: {
    jellyPoints: number;
    /** Spacing (world units) of the background dots that gravity pulls out of place. */
    dotSpacing: number;
    fieldWarp: boolean;
    fieldWarpStrength: number;
    /** False: only the local player's gravity ring shows (less clutter). The tutorial shows all. */
    otherRings: boolean;
    background: number;
    dotColor: number;
    ringColor: number;
    threatColor: number;
  };
  /** Matches (systems/MatchSystem): the points of all lives add up until the time is up. */
  match: {
    /** Length of a match in seconds (0: no end). */
    seconds: number;
  };
  /**
   * The score of one life (core/Score.ts, scoreLife): each stat of the life
   * (PlayerStats, counted by StatsSystem) times its weight, each part rounded
   * to whole points. The points of all lives add up to the saved points total.
   */
  score: {
    /** Points per unit of peak mass (0.1 = 1 point per 10 mass). */
    perPeakMass: number;
    /**
     * Bonus for the best rank by points in the life (1 = the king). Index 0
     * is rank 1; ranks after the end of the list give nothing.
     */
    rankBonus: number[];
    /** Points per second as the king (the player with the most points, with the crown). */
    perKingSecond: number;
    /** Points per player killed whole (absorbed, or crashed by fire). */
    perKill: number;
    /** Points per bite out of another player. */
    perBite: number;
    /** Points per player set on fire. */
    perBurn: number;
    /** Points per fire hit that broke pieces off a player that lived on (a hit that kills is a kill). */
    perCrash: number;
    /** Points per second alive (0.2 = 1 point per 5 s). */
    perSecondAlive: number;
    /** Extra points per player killed by the blast of the player's fireball (the kill gives perKill too). */
    perRingKill: number;
    /** Points per player hurt by the blast of the player's fireball that lived on (its burn and crash give points too). */
    perRingHit: number;
    /** Points per player trapped in the player's fireball when it forms. */
    perTrap: number;
    /** Points per mass that the blast of the player's fireball broke off other players (0.05 = 1 point per 20 mass). */
    perRingDamage: number;
  };
}

/** Candy colors of the small food. */
export const FOOD_COLORS: readonly number[] = [0xff5fa2, 0xffe14d, 0x5ef2a0, 0x55d6ff, 0xff9f45, 0xb98bff, 0x9dff5c, 0xff7b7b];

/**
 * Body colors of the players. Each player gets its own color when it spawns
 * (World.pickSkin keeps the colors of the players in the arena different).
 * Its droplets and shatter pieces have the same color.
 */
export const SLIME_COLORS: readonly number[] = [
  0x8ef03c, // lime
  0xff5fa2, // pink
  0x38d9ff, // cyan
  0xff9f1c, // orange
  0xa66bff, // violet
  0xffe14d, // yellow
  0x3dffb0, // mint
  0xff5a5f, // coral
  0x4d7dff, // blue
  0xe04dff, // magenta
  0x1fc7a6, // teal
  0xffb38a, // peach
];

export function createConfig(): GameConfig {
  return {
    world: {
      width: 5000,
      height: 5000,
      wallStiffness: 12,
      seed: 1337,
    },
    simulation: {
      tickRate: 30,
      maxStepsPerFrame: 5,
      cellSize: 128,
    },
    mass: {
      initial: 100,
      min: 100,
    },
    body: {
      playerBaseRadius: 22,
      neutralMinRadius: 3.5,
      neutralRadiusScale: 2.0,
    },
    gravity: {
      G: 16800,
      exponent: 1.2,
      softening: 30,
      softeningRadiusFactor: 1,
      baseRange: 300,
      rangeReferenceMass: 100,
      rangeMassExponent: 0.25,
      rangeCompressionFactor: 1,
      edgeFadeFraction: 0.45,
      neutralMutualScale: 0.054,
      minSourceMass: 1,
      neutralSourceMinMassForNeutrals: 50,
      maxPlayerAccel: 6700,
      boostEscapeFraction: 0.9,
      boostGravityScale: 0.35,
      predatorPullAtContact: 0.9,
      predatorPullExponent: 0.75,
      predatorPullMinShare: 0.4,
      predatorPullFullRatio: 4,
      maxNeutralAccel: 6700,
      nonPredatorPullFactor: 0.55,
    },
    compression: {
      // Off: the player grows as it eats. The levels stay in the code; only a code change turns them on.
      enabled: false,
      smoothRadiusExponent: 0.3,
      ratio: 4,
      densityFactorPerLevel: 2.5,
      gravityFactorPerLevel: 1.25,
      decompressHysteresis: 0.7,
    },
    movement: {
      baseSpeed: 670,
      fullSpeedMass: 400,
      speedExponent: 0.12,
      drag: 2.0,
      dragMassExponent: 0.1,
      neutralDrag: 0.6,
      neutralMaxSpeed: 1000,
      playerMaxSpeed: 1600,
    },
    boost: {
      speedMultiplier: 1.6,
      dragMultiplier: 1.15,
      massConsumptionPerSecond: 0.05,
      maxConsumptionPerSecond: 0.2,
      strainTime: 3,
      recoverTime: 2,
      minMassToStart: 1,
      minDropletMass: 1.5,
      dropletEjectSpeed: 240,
      ownerImmuneTime: 6,
    },
    absorption: {
      ratio: 1.3,
      neutralRatio: 0,
      neutralContactFactor: 0.25,
      playerOverlapFactor: 0.35,
      biteShare: 0.4,
      biteThrow: 1100,
      biteProtection: 2,
    },
    collision: {
      stiffness: 0.5,
      restitution: 0.15,
      heavyNeutralMass: 50,
    },
    decay: {
      startMass: 500,
      ratePerSecond: 0.003,
      dropletMass: 10,
    },
    shatter: {
      // Off: absorbing a player does not break the absorber. The code stays; only a code change turns it on.
      enabled: false,
      criticalSpecificEnergy: 90000,
      maxFraction: 0.6,
      minBrokenMass: 15,
      regroupTime: 3,
      minPieces: 4,
      maxPieces: 9,
      pieceRatio: 0.62,
      minPieceMass: 4,
      sprayFraction: 0.15,
      sprayDropletMass: 8,
      maxSprayDroplets: 24,
      scatterSpeed: 450,
      scatterImpactFactor: 0.35,
      flyOutTime: 0.8,
      returnSpeed: 1400,
      returnSteer: 7,
      rejoinDelay: 0.4,
    },
    repulsion: {
      cooldown: 7,
      radius: 260,
      impulse: 1200,
      recoil: 0.6,
      massScaleRef: 100,
      massScaleExponent: 0.2,
      massScaleMax: 3,
      protectionTime: 2.5,
      shield: true,
      shieldGap: 60,
      shieldBounce: 0.3,
      pushNoHeatTime: 0.8,
    },
    stone: {
      // Off for now; the values below are the tested ones for when it comes back.
      enabled: false,
      itemCount: 6,
      respawnDelay: 12,
      itemRadius: 26,
      duration: 8,
      maxTime: 14,
      speedMultiplier: 1.3,
      criticalEnergy: 600000,
      minMassShare: 0.4,
      freePieces: true,
      freePieceImmune: 8,
      minHitSpeed: 160,
      hitProtection: 0.6,
      minBreakMass: 50,
      pieceMass: 8,
      maxPieces: 14,
      pieceSpeed: 700,
    },
    fire: {
      enabled: true,
      igniteSpeed: 850,
      heatUpTime: 0.2,
      heatSpread: 100,
      coolDownTime: 0.6,
      wellHeatTime: 0.4,
      boostIgniteTime: 0.5,
      boostKeepsFlame: true,
      burnOutTime: 2.5,
      burnTime: 3.5,
      burnRate: 0.07,
      burnImmuneTime: 3,
      emberMass: 4,
      maxEmbersPerSecond: 5,
      emberSpeed: 300,
      emberRangeSpeed: 0.55,
      emberImmune: 15,
      emberColor: 0xff8a3d,
      ignoreGravity: true,
      crashShare: 0.12,
      crashPieceMass: 30,
      crashMinPieces: 8,
      crashMaxPieces: 16,
      crashPieceSpeed: 650,
      dustMass: 20,
      ring: {
        enabled: true,
        trailTime: 4,
        pointStep: 12,
        minRadius: 55,
        closeReach: 30,
        fuse: 3,
        blastReach: 2.5,
        smallShare: 0.25,
        bigShare: 0.45,
        bigRadius: 300,
        blastSpeed: 650,
        piecePop: 0.45,
        seekDelay: 0.35,
        seekRamp: 0.4,
        seekTime: 6,
        seekSpeed: 1200,
        seekSteer: 7,
        cooldown: 4,
      },
    },
    spawn: {
      protectionTime: 3,
      candidateCount: 24,
      safeMargin: 150,
    },
    neutrals: {
      types: [
        { mass: 1, count: 2600, respawnPerSecond: 50, color: 0xffe14d, palette: FOOD_COLORS },
        { mass: 10, count: 600, respawnPerSecond: 4, color: 0xff5fa2, palette: FOOD_COLORS },
        { mass: 50, count: 140, respawnPerSecond: 0.6, color: 0x4de8d0 },
        { mass: 200, count: 40, respawnPerSecond: 0.15, color: 0xb8a3ff },
      ],
      maxEntities: 12000,
      dropletColor: 0xbff3ff,
    },
    bots: {
      count: 16,
      respawnDelayMin: 2,
      respawnDelayMax: 4,
      thinkInterval: 0.18,
      styles: { newbie: 4, grazer: 3, hunter: 3, pyro: 2, scavenger: 2, pro: 2 },
    },
    camera: {
      baseHalfHeight: 330,
      massExponent: 0.18,
      followSharpness: 9,
      zoomSharpness: 2.5,
    },
    render: {
      jellyPoints: 48,
      dotSpacing: 56,
      fieldWarp: true,
      fieldWarpStrength: 0.55,
      otherRings: false,
      background: 0x1c1440,
      dotColor: 0xc9b8ff,
      ringColor: 0xd9ccff,
      threatColor: 0xff4d6d,
    },
    match: {
      seconds: 900,
    },
    score: {
      perPeakMass: 0.02,
      // Harder moves give much more than mass: a fireball kill 1,000 (900 +
      // the kill), a trap 200, a fireball hit about 190 (150 + the crash and
      // the burn) + 1 point per 20 mass the blast broke off, a kill 100, a
      // fire hit on a heavier player 40 (crash + burn), a bite 20, and 1
      // point per 50 mass.
      rankBonus: [],
      perKingSecond: 2,
      perKill: 100,
      perBite: 20,
      perBurn: 10,
      perCrash: 30,
      perSecondAlive: 0.2,
      perRingKill: 900,
      perRingHit: 150,
      perTrap: 200,
      perRingDamage: 0.05,
    },
  };
}
