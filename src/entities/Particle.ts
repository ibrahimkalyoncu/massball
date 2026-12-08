import { Entity, Kind } from './Entity';

/** `typeIndex` of a loose droplet (boost, shatter spray, decay). */
export const DROPLET_TYPE = -1;
/** `typeIndex` of a shatter piece: a part of a player that tries to return to it. */
export const FRAGMENT_TYPE = -2;

/**
 * Neutral mass: food, droplets, heavy neutral objects and shatter pieces.
 * `typeIndex` points into `config.neutrals.types`, or is DROPLET_TYPE or
 * FRAGMENT_TYPE.
 */
export class Neutral extends Entity {
  readonly typeIndex: number;
  /** Phase for the small idle wobble in the renderer. */
  readonly phase: number;
  /** Simulation time when the object appeared (shatter pieces use it). */
  bornAt = 0;
  /** Flame ring piece: the player it flies to (-1: none), and the time when it stops. */
  seekId = -1;
  seekUntil = 0;

  constructor(id: number, mass: number, color: number, typeIndex: number, phase: number) {
    super(id, Kind.Neutral, mass, color);
    this.typeIndex = typeIndex;
    this.phase = phase;
  }
}

export function isNeutral(e: Entity): e is Neutral {
  return e.kind === Kind.Neutral;
}

/** True for a shatter piece that still belongs to a player. */
export function isOwnedFragment(e: Entity): e is Neutral {
  return e.kind === Kind.Neutral && (e as Neutral).typeIndex === FRAGMENT_TYPE && e.ownerId >= 0;
}
