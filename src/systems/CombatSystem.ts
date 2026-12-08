import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { clearOneShots } from '../input/PlayerCommand';
import { repulsePower, repulseReach, shieldRadius } from '../physics/MassModel';

const neighbors: number[] = [];

/** Counts down cooldowns, protections and the regroup time. */
export function updateTimers(world: World, dt: number): void {
  for (const p of world.players) {
    if (p.repulseCooldown > 0) p.repulseCooldown = Math.max(0, p.repulseCooldown - dt);
    if (p.spawnProtection > 0) p.spawnProtection = Math.max(0, p.spawnProtection - dt);
    if (p.repulseProtection > 0) p.repulseProtection = Math.max(0, p.repulseProtection - dt);
    if (p.pushedTimer > 0) p.pushedTimer = Math.max(0, p.pushedTimer - dt);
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
 * A heavier player pushes harder and farther (`repulsePower`). After the push
 * the player has a shield for `protectionTime` s (`applyShields`).
 */
export function useRepulsion(world: World, p: Player): boolean {
  if (p.repulseCooldown > 0) return false;
  const rc = world.config.repulsion;
  const power = repulsePower(p.mass, world.config);
  const reach = repulseReach(p.mass, world.config);
  const impulse = rc.impulse * power;
  const maxPushedSpeed = world.config.movement.playerMaxSpeed * power;
  const radius = reach + p.radius;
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
    if (edge > reach) continue;
    const falloff = 1 - edge / reach;
    const nx = dx / d;
    const ny = dy / d;
    const massFactor = Math.max(0.12, Math.min(1.5, Math.sqrt(p.mass / e.mass)));
    const dv = impulse * falloff * massFactor;
    e.vx += nx * dv;
    e.vy += ny * dv;
    if (e.kind === Kind.Player) {
      // A strong push throws faster than the normal top speed, and that speed does not set the player on fire.
      const t = e as Player;
      t.pushedTimer = rc.pushNoHeatTime;
      t.pushedMaxSpeed = maxPushedSpeed;
    }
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

/**
 * The shield after a push: no other player comes into the shield ring of a
 * player whose repulse protection runs. A player inside goes back to the
 * ring and loses its approach speed (it bounces off with `shieldBounce`).
 * When two shields meet, they share the correction by mass. Runs after the
 * collisions and before absorption and the next fire contacts.
 */
export function applyShields(world: World): void {
  const cfg = world.config;
  if (!cfg.repulsion.shield) return;
  const bounce = cfg.repulsion.shieldBounce;
  const players = world.players;
  for (let i = 0; i < players.length; i++) {
    const s = players[i];
    if (s.repulseProtection <= 0 || !s.alive) continue;
    const ring = shieldRadius(s.mass, s.radius, cfg);
    for (let j = 0; j < players.length; j++) {
      const t = players[j];
      if (t === s || !t.alive) continue;
      let dx = t.x - s.x;
      let dy = t.y - s.y;
      const reach = ring + t.radius;
      let d2 = dx * dx + dy * dy;
      if (d2 >= reach * reach) continue;
      if (d2 < 1e-8) {
        dx = 1;
        dy = 0;
        d2 = 1;
      }
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      const overlap = reach - d;
      const shared = t.repulseProtection > 0;
      const wt = shared ? s.mass / (s.mass + t.mass) : 1;
      t.x += nx * overlap * wt;
      t.y += ny * overlap * wt;
      if (shared) {
        s.x -= nx * overlap * (1 - wt);
        s.y -= ny * overlap * (1 - wt);
      }
      const vn = (t.vx - s.vx) * nx + (t.vy - s.vy) * ny;
      if (vn < 0) {
        const j2 = -(1 + bounce) * vn;
        t.vx += nx * j2 * wt;
        t.vy += ny * j2 * wt;
        if (shared) {
          s.vx -= nx * j2 * (1 - wt);
          s.vy -= ny * j2 * (1 - wt);
        }
      }
    }
  }
}
