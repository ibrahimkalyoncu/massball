import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { neutralRadius } from '../physics/MassModel';

/**
 * Boost: active while the button is held. It burns a share of the player's
 * own mass every second and releases that mass behind the player as edible
 * droplets. It stops by itself at the minimum mass. No cooldown.
 * The share rises while the boost runs (boostStrain), so a long boost costs
 * more than the food the player collects on the way.
 */
export function updateBoost(world: World, dt: number): void {
  const cfg = world.config;
  const b = cfg.boost;
  const min = cfg.mass.min;

  for (const p of world.players) {
    const wants = p.command.boost;
    if (!p.boosting) {
      if (wants && p.mass > min + b.minMassToStart) p.boosting = true;
    } else if (!wants || p.mass <= min) {
      p.boosting = false;
    }

    if (p.boosting) p.boostStrain = Math.min(1, p.boostStrain + dt / b.strainTime);
    else p.boostStrain = Math.max(0, p.boostStrain - dt / b.recoverTime);

    if (p.boosting) {
      const rate = boostConsumption(p.boostStrain, cfg);
      const consume = Math.min(p.mass * rate * dt, p.mass - min);
      p.mass -= consume;
      p.boostDebt += consume;
      if (p.mass <= min + 1e-9) {
        p.mass = min;
        p.boosting = false;
      }
      if (p.boostDebt >= b.minDropletMass) {
        releaseDroplet(world, p, p.boostDebt);
        p.boostDebt = 0;
      }
    }

    if (!p.boosting && p.boostDebt > 0) {
      // Too little for a droplet: the arena gets it back (SpawnSystem).
      world.arenaMassPool += p.boostDebt;
      p.boostDebt = 0;
    }
  }
}

/** Share of the mass that the boost burns per second at this strain (0..1). */
export function boostConsumption(strain: number, cfg: World['config']): number {
  const b = cfg.boost;
  return b.massConsumptionPerSecond + (b.maxConsumptionPerSecond - b.massConsumptionPerSecond) * strain;
}

function releaseDroplet(world: World, p: Player, mass: number): void {
  const cfg = world.config;
  const rng = world.rng;
  let dx = p.command.moveX;
  let dy = p.command.moveY;
  const mag = Math.sqrt(dx * dx + dy * dy);
  if (mag < 0.2) {
    dx = p.facingX;
    dy = p.facingY;
  } else {
    dx /= mag;
    dy /= mag;
  }
  const r = neutralRadius(mass, cfg);
  const jitter = (rng.next() - 0.5) * p.radius * 0.8;
  const x = p.x - dx * (p.radius + r + 1) - dy * jitter;
  const y = p.y - dy * (p.radius + r + 1) + dx * jitter;
  const eject = cfg.boost.dropletEjectSpeed;
  const side = (rng.next() - 0.5) * 60;
  const vx = p.vx * 0.35 - dx * eject * 0.4 - dy * side;
  const vy = p.vy * 0.35 - dy * eject * 0.4 + dx * side;
  world.spawnDroplet(x, y, vx, vy, mass, p.id, cfg.boost.ownerImmuneTime, p.color);
}
