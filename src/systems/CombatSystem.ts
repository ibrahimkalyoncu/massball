import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { clearOneShots } from '../input/PlayerCommand';

const neighbors: number[] = [];

/** Counts down cooldowns, protections and the regroup time. */
export function updateTimers(world: World, dt: number): void {
  for (const p of world.players) {
    if (p.repulseCooldown > 0) p.repulseCooldown = Math.max(0, p.repulseCooldown - dt);
    if (p.spawnProtection > 0) p.spawnProtection = Math.max(0, p.spawnProtection - dt);
    if (p.repulseProtection > 0) p.repulseProtection = Math.max(0, p.repulseProtection - dt);
    if (p.regroupTimer > 0) p.regroupTimer = Math.max(0, p.regroupTimer - dt);
  }
}

/** Runs the one-shot abilities the players asked for in this tick. */
export function applyAbilities(world: World): void {
  for (const p of world.players) {
    const cmd = p.command;
    if (cmd.repulse) useRepulsion(world, p);
    clearOneShots(cmd);
  }
}

/**
 * Repulsion: an energy wave that pushes nearby bodies away. Light bodies fly
 * far; heavy bodies barely move and push the player back instead (recoil).
 * The player cannot be absorbed for a short time.
 */
export function useRepulsion(world: World, p: Player): boolean {
  if (p.repulseCooldown > 0) return false;
  const rc = world.config.repulsion;
  const radius = rc.radius + p.radius;
  const entities = world.entities;
  let recoilX = 0;
  let recoilY = 0;

  const count = world.hash.query(p.x, p.y, radius + 80, neighbors);
  for (let k = 0; k < count; k++) {
    const e = entities[neighbors[k]];
    if (e === p) continue;
    let dx = e.x - p.x;
    let dy = e.y - p.y;
    let d = Math.sqrt(dx * dx + dy * dy);
    if (d < 1e-6) {
      dx = 1;
      dy = 0;
      d = 1;
    }
    const edge = Math.max(0, d - e.radius - p.radius);
    if (edge > rc.radius) continue;
    const falloff = 1 - edge / rc.radius;
    const nx = dx / d;
    const ny = dy / d;
    const massFactor = Math.max(0.12, Math.min(1.5, Math.sqrt(p.mass / e.mass)));
    const dv = rc.impulse * falloff * massFactor;
    e.vx += nx * dv;
    e.vy += ny * dv;
    if (e.mass > p.mass) {
      const recoil = rc.impulse * falloff * (1 - Math.sqrt(p.mass / e.mass)) * rc.recoil;
      recoilX -= nx * recoil;
      recoilY -= ny * recoil;
    }
  }

  const rl = Math.sqrt(recoilX * recoilX + recoilY * recoilY);
  if (rl > rc.impulse) {
    recoilX *= rc.impulse / rl;
    recoilY *= rc.impulse / rl;
  }
  p.vx += recoilX;
  p.vy += recoilY;
  p.repulseProtection = rc.protectionTime;
  p.repulseCooldown = rc.cooldown;
  world.events.push({ type: 'repulse', playerId: p.id, x: p.x, y: p.y, radius });
  return true;
}
