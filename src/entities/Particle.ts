import { Entity, Kind } from './Entity';

/**
 * Neutral mass: food, droplets and heavy neutral objects.
 * `typeIndex` points into `config.neutrals.types`; -1 marks a droplet that a
 * player released (boost, mass cutter, decay).
 */
export class Neutral extends Entity {
  readonly typeIndex: number;
  /** Phase for the small idle wobble in the renderer. */
  readonly phase: number;

  constructor(id: number, mass: number, color: number, typeIndex: number, phase: number) {
    super(id, Kind.Neutral, mass, color);
    this.typeIndex = typeIndex;
    this.phase = phase;
  }
}

export function isNeutral(e: Entity): e is Neutral {
  return e.kind === Kind.Neutral;
}
