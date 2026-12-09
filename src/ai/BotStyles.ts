/**
 * Bot styles: each bot plays like one kind of player. The style sets its
 * level (skill: reaction time and aim) and its habits (what it chases, how
 * early it runs, how it uses boost, push and fire).
 *
 * `GameConfig.bots.styles` gives the share of each style in the arena.
 */

export type BotStyleId = 'newbie' | 'grazer' | 'hunter' | 'pyro' | 'scavenger' | 'pro' | 'classic';

export interface BotStyle {
  readonly id: BotStyleId;
  /** Ranges [min, max] of the personality values (0..1). Skill: reaction time and aim. */
  readonly skill: readonly [number, number];
  /** Likes to chase players and to take risks. */
  readonly aggression: readonly [number, number];
  /** Flees earlier and harder. */
  readonly caution: readonly [number, number];
  /** Multiplier on how far the bot looks for food and players. */
  readonly sight: number;
  /** Multiplier on the distance at which the bot sees a threat and runs. */
  readonly awareness: number;
  /** Weight of a player to eat against food (1: as before). */
  readonly appetite: number;
  /** Extra weight of the player it chased last time: it keeps to one target. */
  readonly focus: number;
  /** Multiplier on the chance to boost at prey. */
  readonly boostUse: number;
  /** Multiplier on the chance to push when it should. */
  readonly pushUse: number;
  /** Multiplier on the chance to start a fire run-up at a bigger player. */
  readonly fireLust: number;
  /** When it blazes near a bigger player, it flies a flame ring around it. */
  readonly ringMaker: boolean;
  /**
   * Starts a fire run-up only at a big player that is slow enough for a
   * flame ring (the pieces then come back to it): fire that pays.
   */
  readonly pickyFire: boolean;
  /** Chance per think to wander about instead of going to the best food (it does not plan). */
  readonly wander: number;
  /**
   * Extra value of the leftovers of other players (boost drops, embers,
   * pieces); with no good food it waits at the edge of a fight.
   */
  readonly scavenge: number;
  /** Chance per think to stop paying attention for a moment (it drifts). */
  readonly daydream: number;
  /** Names it can take. They look like the names that people give themselves. */
  readonly names: readonly string[];
}

export const BOT_STYLES: Readonly<Record<BotStyleId, BotStyle>> = {
  /** New to the game: slow, sees danger late, forgets to boost and push, drifts now and then. */
  newbie: {
    id: 'newbie',
    skill: [0.05, 0.25],
    aggression: [0.2, 0.5],
    caution: [0.1, 0.4],
    sight: 0.6,
    awareness: 0.5,
    appetite: 0.7,
    focus: 0,
    boostUse: 0.35,
    pushUse: 0.35,
    fireLust: 0,
    ringMaker: false,
    pickyFire: false,
    wander: 0.35,
    scavenge: 0,
    daydream: 0.08,
    names: ['Player', 'noob', 'first time', 'help', 'bloop', 'tiny', 'hello', 'lol', 'mimi', 'bubbles', 'jelly', 'just looking'],
  },
  /** Eats food, keeps away from players, runs early. Grows quietly. */
  grazer: {
    id: 'grazer',
    skill: [0.4, 0.7],
    aggression: [0.05, 0.25],
    caution: [0.7, 1],
    sight: 1,
    awareness: 1.2,
    appetite: 0.25,
    focus: 0,
    boostUse: 0.4,
    pushUse: 1,
    fireLust: 0,
    ringMaker: false,
    pickyFire: false,
    wander: 0,
    scavenge: 0.3,
    daydream: 0,
    names: ['snacky', 'nom nom', 'hungry', 'crumbs', 'muffin', 'peanut', 'chill', 'pudding', 'leaf', 'cookie'],
  },
  /** Chases players: sees far, keeps to one target, boosts at it, takes risks. */
  hunter: {
    id: 'hunter',
    skill: [0.6, 0.85],
    aggression: [0.8, 1],
    caution: [0.1, 0.35],
    sight: 1.25,
    awareness: 0.9,
    appetite: 2.5,
    focus: 1,
    boostUse: 1.3,
    pushUse: 0.8,
    fireLust: 0.3,
    ringMaker: false,
    pickyFire: false,
    wander: 0,
    scavenge: 0,
    daydream: 0,
    names: ['Predator', 'Apex', 'Fang', 'Wolf', 'Viper', 'Shark', 'Raptor', 'Talon', 'Hunter'],
  },
  /** Loves fire: runs up at big players and flies flame rings around them. */
  pyro: {
    id: 'pyro',
    skill: [0.6, 0.85],
    aggression: [0.6, 0.9],
    caution: [0.3, 0.6],
    sight: 1.15,
    awareness: 0.9,
    appetite: 0.7,
    focus: 0.3,
    boostUse: 1,
    pushUse: 1,
    fireLust: 6,
    ringMaker: true,
    pickyFire: false,
    wander: 0,
    scavenge: 0,
    daydream: 0,
    names: ['Blaze', 'Ember', 'Firefly', 'Inferno', 'Spark', 'Phoenix', 'Torch', 'Ash'],
  },
  /** Lives on the leftovers of others: embers, boost drops, weak players after a fight. */
  scavenger: {
    id: 'scavenger',
    skill: [0.5, 0.8],
    aggression: [0.3, 0.6],
    caution: [0.5, 0.8],
    sight: 1.35,
    awareness: 1,
    appetite: 1,
    focus: 0.3,
    boostUse: 0.8,
    pushUse: 1,
    fireLust: 0.3,
    ringMaker: false,
    pickyFire: false,
    wander: 0,
    scavenge: 1.5,
    daydream: 0,
    names: ['Vulture', 'Leftovers', 'Crow', 'Hyena', 'Sneaky', 'Magpie', 'Jackal', 'Raccoon'],
  },
  /**
   * An expert: fast and exact, careful, and it does not spend mass on fire
   * runs (with the fireball rule, pros that flew rings did worse).
   */
  pro: {
    id: 'pro',
    skill: [0.88, 1],
    aggression: [0.4, 0.7],
    caution: [0.6, 0.9],
    sight: 1.2,
    awareness: 1.15,
    appetite: 1,
    focus: 0.6,
    boostUse: 0.7,
    pushUse: 1.2,
    fireLust: 2,
    ringMaker: false,
    pickyFire: true,
    wander: 0,
    scavenge: 0.6,
    daydream: 0,
    names: ['Nova', 'Zenith', 'Quasar', 'Pulsar', 'Eclipse', 'Orbit', 'Vortex', 'Astra'],
  },
  /** The bots before styles: random personality, all habits as the base rules. */
  classic: {
    id: 'classic',
    skill: [0.35, 0.95],
    aggression: [0.2, 0.95],
    caution: [0.2, 0.9],
    sight: 1,
    awareness: 1,
    appetite: 1,
    focus: 0,
    boostUse: 1,
    pushUse: 1,
    fireLust: 1,
    ringMaker: false,
    pickyFire: false,
    wander: 0,
    scavenge: 0,
    daydream: 0,
    names: [
      'Nova', 'Quark', 'Pulsar', 'Nebula', 'Comet', 'Orbit', 'Vortex', 'Ion',
      'Halo', 'Zenith', 'Flux', 'Echo', 'Drift', 'Ember', 'Prism', 'Lumen',
      'Rift', 'Astra', 'Photon', 'Tidal', 'Aurora', 'Cosmo', 'Gravia', 'Meteor',
    ],
  },
};

export const BOT_STYLE_IDS = Object.keys(BOT_STYLES) as BotStyleId[];

/**
 * The style for the next bot: the one furthest below its share, given the
 * styles of the bots that are there (`counts`). Equal shares give a fixed mix.
 */
export function pickStyle(weights: Readonly<Partial<Record<BotStyleId, number>>>, counts: Readonly<Partial<Record<BotStyleId, number>>>): BotStyleId {
  let total = 0;
  let bots = 0;
  for (const id of BOT_STYLE_IDS) {
    total += Math.max(0, weights[id] ?? 0);
    bots += counts[id] ?? 0;
  }
  if (total <= 0) return 'classic';
  let best: BotStyleId = 'classic';
  let bestGap = -Infinity;
  for (const id of BOT_STYLE_IDS) {
    const w = Math.max(0, weights[id] ?? 0);
    if (w <= 0) continue;
    const gap = (w / total) * (bots + 1) - (counts[id] ?? 0);
    if (gap > bestGap) {
      bestGap = gap;
      best = id;
    }
  }
  return best;
}
