import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import type { Neutral } from '../entities/Particle';

/**
 * Semi-implicit Euler with exponential damping:
 *   a = gravity + force / mass + wall
 *   v = (v + a * dt) * e^(-drag * dt)
 *   x = x + v * dt
 */
export function integrate(world: World, dt: number): void {
  const cfg = world.config;
  const entities = world.entities;
  const w = cfg.world.width;
  const h = cfg.world.height;
  const wallK = cfg.world.wallStiffness;
  const neutralDamp = Math.exp(-cfg.movement.neutralDrag * dt);
  const neutralMax = cfg.movement.neutralMaxSpeed;
  const playerMax = cfg.movement.playerMaxSpeed;
  // Flame ring pieces fly to their owner (FlameRingSystem): they can catch it at full boost.
  const seekMax = playerMax + cfg.fire.ring.seekSpeed;

  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    const invMass = 1 / e.mass;
    let ax = e.gx + e.fx * invMass;
    let ay = e.gy + e.fy * invMass;

    // Soft arena walls.
    const r = e.radius;
    if (e.x < r) ax += (r - e.x) * wallK;
    else if (e.x > w - r) ax -= (e.x - (w - r)) * wallK;
    if (e.y < r) ay += (r - e.y) * wallK;
    else if (e.y > h - r) ay -= (e.y - (h - r)) * wallK;

    let damp: number;
    let maxSpeed: number;
    if (e.kind === Kind.Player) {
      const p = e as Player;
      damp = Math.exp(-p.effectiveDrag * dt);
      // A player thrown by a strong push may fly faster for a moment (CombatSystem).
      maxSpeed = p.pushedTimer > 0 ? Math.max(playerMax, p.pushedMaxSpeed) : playerMax;
    } else {
      damp = neutralDamp;
      maxSpeed = (e as Neutral).seekId >= 0 ? Math.max(neutralMax, seekMax) : neutralMax;
    }

    let vx = (e.vx + ax * dt) * damp;
    let vy = (e.vy + ay * dt) * damp;
    const v2 = vx * vx + vy * vy;
    if (v2 > maxSpeed * maxSpeed) {
      const s = maxSpeed / Math.sqrt(v2);
      vx *= s;
      vy *= s;
    }
    e.vx = vx;
    e.vy = vy;
    let x = e.x + vx * dt;
    let y = e.y + vy * dt;
    // Hard limit: the center never leaves the arena.
    if (x < 0) {
      x = 0;
      if (e.vx < 0) e.vx = 0;
    } else if (x > w) {
      x = w;
      if (e.vx > 0) e.vx = 0;
    }
    if (y < 0) {
      y = 0;
      if (e.vy < 0) e.vy = 0;
    } else if (y > h) {
      y = h;
      if (e.vy > 0) e.vy = 0;
    }
    e.x = x;
    e.y = y;
    e.fx = 0;
    e.fy = 0;
    if (e.ownerImmune > 0) e.ownerImmune -= dt;
  }
}
