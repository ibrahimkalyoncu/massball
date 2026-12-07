import type { World } from '../core/World';
import { playerDrag, playerMaxSpeed, thrustForTerminalSpeed } from '../physics/MassModel';

/** Computes the mass-dependent speed and drag of every player (before gravity). */
export function prepareMovement(world: World, dt: number): void {
  const cfg = world.config;
  for (const p of world.players) {
    p.maxSpeed = playerMaxSpeed(p.mass, cfg) * (p.stoneTimer > 0 ? cfg.stone.speedMultiplier : 1);
    p.drag = playerDrag(p.mass, cfg);
    p.thrustAccel = thrustForTerminalSpeed(p.maxSpeed, p.drag, dt);
    p.boostThrustAccel = thrustForTerminalSpeed(
      p.maxSpeed * cfg.boost.speedMultiplier,
      p.drag * cfg.boost.dragMultiplier,
      dt,
    );
    p.effectiveDrag = p.drag;
  }
}

/**
 * Movement applies a thrust force. It never sets the position or velocity
 * directly, so players keep momentum and gravity still acts on them.
 * With no other force the terminal speed is exactly maxSpeed (x boost).
 */
export function applyMovementForces(world: World, dt: number): void {
  const cfg = world.config;
  for (const p of world.players) {
    const cmd = p.command;
    let mx = cmd.moveX;
    let my = cmd.moveY;
    let mag = Math.sqrt(mx * mx + my * my);
    if (mag > 1) {
      mx /= mag;
      my /= mag;
      mag = 1;
    }
    if (mag > 0.05) {
      p.facingX = mx / mag;
      p.facingY = my / mag;
    }

    let speed = p.maxSpeed;
    let drag = p.drag;
    if (p.boosting) {
      speed *= cfg.boost.speedMultiplier;
      drag *= cfg.boost.dragMultiplier;
      // Boost always pushes at full thrust, in the input or facing direction.
      if (mag < 0.2) {
        mx = p.facingX;
        my = p.facingY;
      } else {
        mx /= mag;
        my /= mag;
      }
    }
    p.effectiveDrag = drag;
    const accel = thrustForTerminalSpeed(speed, drag, dt);
    p.fx += mx * accel * p.mass;
    p.fy += my * accel * p.mass;
  }
}
