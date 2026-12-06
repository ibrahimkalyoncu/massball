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

/** Compression level for a mass, without hysteresis (no upper limit). */
export function getCompressionLevel(mass: number, cfg: GameConfig): number {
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

/** Player radius. Compression raises density, so the radius drops at each new level. */
export function playerRadius(mass: number, level: number, cfg: GameConfig): number {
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
    Math.pow(g.rangeCompressionFactor, level)
  );
}

/**
 * Multiplier on outgoing gravity: compression bonus and magnet.
 * Incoming gravity is never multiplied.
 */
export function gravityMultiplier(level: number, magnetActive: boolean, cfg: GameConfig): number {
  const compression = Math.pow(cfg.compression.gravityFactorPerLevel, level);
  return magnetActive ? compression * cfg.magnet.gravityMultiplier : compression;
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

/** speed = baseSpeed * (initial / mass)^exponent. Smaller players are faster. */
export function playerMaxSpeed(mass: number, cfg: GameConfig): number {
  return cfg.movement.baseSpeed * Math.pow(cfg.mass.initial / mass, cfg.movement.speedExponent);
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
