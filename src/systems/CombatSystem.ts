import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { clearOneShots } from '../input/PlayerCommand';
import { neutralRadius } from '../physics/MassModel';

const neighbors: number[] = [];

/** Counts down cooldowns, ability durations and protections. */
export function updateTimers(world: World, dt: number): void {
  for (const p of world.players) {
    if (p.cutterCooldown > 0) p.cutterCooldown = Math.max(0, p.cutterCooldown - dt);
    if (p.repulseCooldown > 0) p.repulseCooldown = Math.max(0, p.repulseCooldown - dt);
    if (p.magnetTimer > 0) p.magnetTimer = Math.max(0, p.magnetTimer - dt);
    if (p.spawnProtection > 0) p.spawnProtection = Math.max(0, p.spawnProtection - dt);
    if (p.repulseProtection > 0) p.repulseProtection = Math.max(0, p.repulseProtection - dt);
    if (p.cutProtection > 0) p.cutProtection = Math.max(0, p.cutProtection - dt);
  }
}

/** Runs the one-shot abilities the players asked for in this tick. */
export function applyAbilities(world: World): void {
  for (const p of world.players) {
    const cmd = p.command;
    if (cmd.magnet) activateMagnet(world, p);
    if (cmd.cutter) useMassCutter(world, p);
    if (cmd.repulse) useRepulsion(world, p);
    clearOneShots(cmd);
  }
}

export function activateMagnet(world: World, p: Player): boolean {
  if (p.magnets <= 0 || p.magnetTimer > 0) return false;
  p.magnets--;
  p.magnetTimer = world.config.magnet.duration;
  world.events.push({ type: 'magnetOn', playerId: p.id });
  return true;
}

/** The nearest larger player in cutter range that is not protected, or null. */
export function findCutterTarget(world: World, p: Player): Player | null {
  const range = world.config.massCutter.range;
  let best: Player | null = null;
  let bestDist = Infinity;
  for (const other of world.players) {
    if (other === p || other.mass <= p.mass || other.cutProtection > 0) continue;
    if (other.mass <= world.config.mass.min) continue;
    const dx = other.x - p.x;
    const dy = other.y - p.y;
    const edge = Math.sqrt(dx * dx + dy * dy) - p.radius - other.radius;
    if (edge <= range && edge < bestDist) {
      bestDist = edge;
      best = other;
    }
  }
  return best;
}

/**
 * Mass Cutter: a smaller player cuts a share of a larger player's mass.
 * The cut mass sprays out toward the attacker as edible droplets.
 * Without a valid target nothing happens and the cooldown does not start.
 */
export function useMassCutter(world: World, p: Player): boolean {
  if (p.cutterCooldown > 0) return false;
  const cfg = world.config;
  const mc = cfg.massCutter;
  const target = findCutterTarget(world, p);
  if (!target) {
    world.events.push({ type: 'cutMiss', playerId: p.id });
    return false;
  }
  const amount = Math.min(target.mass * mc.damageFraction, target.mass - cfg.mass.min);
  if (amount <= 0) return false;

  target.mass -= amount;
  target.cutProtection = mc.protectionTime;
  p.cutterCooldown = mc.cooldown;

  let nx = p.x - target.x;
  let ny = p.y - target.y;
  const len = Math.sqrt(nx * nx + ny * ny);
  if (len < 1e-6) {
    nx = 1;
    ny = 0;
  } else {
    nx /= len;
    ny /= len;
  }

  const count = Math.max(mc.minDroplets, Math.min(mc.maxDroplets, Math.round(Math.sqrt(amount))));
  const each = amount / count;
  const r = neutralRadius(each, cfg);
  const spread = 1.3;
  const rng = world.rng;
  for (let k = 0; k < count; k++) {
    const offset = (count === 1 ? 0 : k / (count - 1) - 0.5) * spread + (rng.next() - 0.5) * 0.2;
    const c = Math.cos(offset);
    const s = Math.sin(offset);
    const dx = nx * c - ny * s;
    const dy = nx * s + ny * c;
    const dist = target.radius + r + 2;
    const speed = mc.spraySpeed * rng.range(0.7, 1.15);
    world.spawnDroplet(
      target.x + dx * dist,
      target.y + dy * dist,
      target.vx + dx * speed,
      target.vy + dy * speed,
      each,
      target.id,
      mc.ownerImmuneTime,
      cfg.neutrals.dropletColor,
    );
  }

  world.events.push({
    type: 'cut',
    attackerId: p.id,
    targetId: target.id,
    amount,
    x: target.x + nx * target.radius,
    y: target.y + ny * target.radius,
    nx,
    ny,
  });
  return true;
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
