import { Entity, Kind } from './Entity';

export type PowerUpType = 'magnet';

/**
 * A collectible power-up. It is also a physical body with a small mass,
 * so gravity moves it like everything else.
 */
export class PowerUp extends Entity {
  readonly powerType: PowerUpType;

  constructor(id: number, mass: number, powerType: PowerUpType) {
    super(id, Kind.PowerUp, mass, 0x9252ce);
    this.powerType = powerType;
  }
}

export function isPowerUp(e: Entity): e is PowerUp {
  return e.kind === Kind.PowerUp;
}
