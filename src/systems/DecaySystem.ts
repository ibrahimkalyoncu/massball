import type { World } from '../core/World';

/**
 * Large players slowly lose mass, so an early leader cannot keep the arena
 * forever. The lost mass goes into the arena pool, and the spawn system
 * returns it to the arena as neutral droplets far from the player.
 */
export function updateDecay(world: World, dt: number): void {
  const d = world.config.decay;
  if (d.ratePerSecond <= 0) return;
  for (const p of world.players) {
    // Players absorbed in this tick stay in the list until the flush.
    if (!p.alive || p.mass <= d.startMass) continue;
    const loss = (p.mass - d.startMass) * d.ratePerSecond * dt;
    p.mass -= loss;
    world.arenaMassPool += loss;
  }
}
