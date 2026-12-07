export const Kind = {
  Player: 0,
  Neutral: 1,
} as const;
export type Kind = (typeof Kind)[keyof typeof Kind];

/**
 * Every physical object in the arena. Each one has mass, is a gravity source
 * and a gravity target. Mass and radius are separate values because
 * compression changes the radius without changing the mass.
 */
export class Entity {
  readonly id: number;
  readonly kind: Kind;
  alive = true;
  /** Position in `world.entities`. The world updates it when the array changes. */
  index = -1;

  /** Position at the end of the last tick, and at the start of it (for render interpolation). */
  x = 0;
  y = 0;
  prevX = 0;
  prevY = 0;
  vx = 0;
  vy = 0;

  /** Non-gravity force accumulator for the current tick (movement, thrust). */
  fx = 0;
  fy = 0;
  /** Gravity force accumulator for the current tick. */
  gfx = 0;
  gfy = 0;
  /** Players only: gravity from bodies that cannot absorb them (limited as a sum). */
  nfx = 0;
  nfy = 0;
  /** Net gravitational acceleration after the limits. Kept for the renderer and the AI. */
  gx = 0;
  gy = 0;

  mass: number;
  radius = 1;

  /** Values the gravity system computes once per tick. */
  massPow = 0;
  gravityRange = 0;
  gravityMultiplier = 1;
  /** softening² + (radius * factor)² of this entity as a gravity source. */
  softening2 = 0;

  /**
   * Droplets and shatter pieces remember who released them. For `ownerImmune`
   * seconds the owner does not attract them, and it does not absorb droplets,
   * so they can leave its gravity well.
   */
  ownerId = -1;
  ownerImmune = 0;

  color: number;

  constructor(id: number, kind: Kind, mass: number, color: number) {
    this.id = id;
    this.kind = kind;
    this.mass = mass;
    this.color = color;
  }

  setPosition(x: number, y: number): void {
    this.x = x;
    this.y = y;
    this.prevX = x;
    this.prevY = y;
  }
}
