import type { GameConfig } from '../core/GameConfig';
import { smoothstep01 } from './Vector2';

/**
 * Pure functions that turn mass and compression level into physical values.
 * The physics, the renderer, the AI and the tests all use these same
 * functions, so for example the gravity ring the renderer draws is exactly
 * the range the physics uses.
 */

/** Mass at which compression level `level` starts: initial * ratio^level. */
export function thresholdForLevel(level: number, cfg: GameConfig): number {
  return cfg.mass.initial * Math.pow(cfg.compression.ratio, level);
}

/** Compression level for a mass, without hysteresis (no upper limit). Always 0 with levels off. */
export function getCompressionLevel(mass: number, cfg: GameConfig): number {
  if (!cfg.compression.enabled) return 0;
  let level = 0;
  while (mass >= thresholdForLevel(level + 1, cfg)) level++;
  return level;
}

/** Progress (0..1) from the threshold of `level` to the next threshold, on a log scale. */
export function compressionProgress(mass: number, level: number, cfg: GameConfig): number {
  const low = thresholdForLevel(level, cfg);
  const t = Math.log(Math.max(mass, 1e-9) / low) / Math.log(cfg.compression.ratio);
  return t < 0 ? 0 : t > 1 ? 1 : t;
}

/**
 * The level that sets the gravity: the compression level, or with levels off
 * a smooth fraction that grows with the mass.
 */
export function gravityLevel(mass: number, level: number, cfg: GameConfig): number {
  if (cfg.compression.enabled) return level;
  return Math.max(0, Math.log(Math.max(mass, 1e-9) / cfg.mass.initial) / Math.log(cfg.compression.ratio));
}

/** Player radius. Compression raises density, so the radius drops at each new level. */
export function playerRadius(mass: number, level: number, cfg: GameConfig): number {
  if (!cfg.compression.enabled) {
    return cfg.body.playerBaseRadius * Math.pow(mass / cfg.mass.initial, cfg.compression.smoothRadiusExponent);
  }
  const density = Math.pow(cfg.compression.densityFactorPerLevel, level);
  return cfg.body.playerBaseRadius * Math.sqrt(mass / (cfg.mass.initial * density));
}

export function neutralRadius(mass: number, cfg: GameConfig): number {
  return cfg.body.neutralMinRadius + cfg.body.neutralRadiusScale * Math.sqrt(mass);
}

/** Gravitational interaction range. Larger mass gives a wider range. */
export function gravityRange(mass: number, level: number, cfg: GameConfig): number {
  const g = cfg.gravity;
  return (
    g.baseRange *
    Math.pow(mass / g.rangeReferenceMass, g.rangeMassExponent) *
    Math.pow(g.rangeCompressionFactor, gravityLevel(mass, level, cfg))
  );
}

/** Multiplier on outgoing gravity from compression. Incoming gravity is never multiplied. */
export function gravityMultiplier(level: number, cfg: GameConfig): number {
  return Math.pow(cfg.compression.gravityFactorPerLevel, level);
}

/**
 * Upper limit for the pull (acceleration) of one predator on a player.
 * It is `predatorPullAtContact` of the player's boost thrust when the bodies
 * touch and falls to zero at the edge of the predator's range, so escaping
 * gets easier with every unit of distance.
 */
export function predatorPullLimit(distance: number, contact: number, range: number, boostThrust: number, cfg: GameConfig): number {
  const g = cfg.gravity;
  const span = Math.max(1, range - contact);
  const u = Math.min(1, Math.max(0, (distance - contact) / span));
  return g.predatorPullAtContact * Math.pow(1 - u, g.predatorPullExponent) * boostThrust;
}

/**
 * Share (0..1) of the predator pull limit for a predator of mass `source` and
 * a prey of mass `target`: a small mass ratio gives a shallow well.
 */
export function predatorPullRatioShare(source: number, target: number, cfg: GameConfig): number {
  const g = cfg.gravity;
  const low = cfg.absorption.ratio;
  if (g.predatorPullFullRatio <= low) return 1;
  const u = (source / target - low) / (g.predatorPullFullRatio - low);
  return g.predatorPullMinShare + (1 - g.predatorPullMinShare) * (u < 0 ? 0 : u > 1 ? 1 : u);
}

/**
 * Gravity fades smoothly to zero over the outer `fadeFraction` of the range.
 * Inside that zone the full force applies.
 */
export function rangeFalloff(distance: number, range: number, fadeFraction: number): number {
  if (distance >= range) return 0;
  const fadeStart = range * (1 - fadeFraction);
  if (distance <= fadeStart) return 1;
  return smoothstep01((range - distance) / (range - fadeStart));
}

/**
 * Full speed up to `fullSpeedMass`, then speed = baseSpeed * (fullSpeedMass / mass)^exponent:
 * heavier players are slower, but only slowly.
 */
export function playerMaxSpeed(mass: number, cfg: GameConfig): number {
  const m = cfg.movement;
  if (mass <= m.fullSpeedMass) return m.baseSpeed;
  return m.baseSpeed * Math.pow(m.fullSpeedMass / mass, m.speedExponent);
}

/** Linear drag. Heavier players respond more slowly. */
export function playerDrag(mass: number, cfg: GameConfig): number {
  return cfg.movement.drag * Math.pow(cfg.mass.initial / mass, cfg.movement.dragMassExponent);
}

/**
 * The thrust acceleration that gives exactly `speed` as terminal speed with
 * the integrator in Integrator.ts (velocity += a*dt, then velocity *= e^(-drag*dt)).
 */
export function thrustForTerminalSpeed(speed: number, drag: number, dt: number): number {
  const e = Math.exp(-drag * dt);
  return (speed * (1 - e)) / (dt * e);
}

/** The force on a target from a source, before range falloff and limits. */
export function gravityForce(
  sourceMass: number,
  targetMass: number,
  distance: number,
  softening: number,
  cfg: GameConfig,
): number {
  const g = cfg.gravity;
  return (
    (g.G * Math.pow(sourceMass * targetMass, g.exponent)) /
    (distance * distance + softening * softening)
  );
}

/** Push power of a player: 1 at `massScaleRef`, more for heavier players, at most `massScaleMax`. */
export function repulsePower(mass: number, cfg: GameConfig): number {
  const r = cfg.repulsion;
  return Math.min(r.massScaleMax, Math.max(1, Math.pow(mass / r.massScaleRef, r.massScaleExponent)));
}

/** Reach of a push from the body edge: grows with the square root of the power. */
export function repulseReach(mass: number, cfg: GameConfig): number {
  return cfg.repulsion.radius * Math.sqrt(repulsePower(mass, cfg));
}

/** Radius of the shield ring after a push: no other player comes closer to the center. */
export function shieldRadius(mass: number, bodyRadius: number, cfg: GameConfig): number {
  return bodyRadius + cfg.repulsion.shieldGap * Math.sqrt(repulsePower(mass, cfg));
}
