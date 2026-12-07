import { COLOR_PROGRESSION, type GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { neutralRadius, playerRadius } from '../physics/MassModel';
import { refreshPlayerDerived } from './CompressionSystem';

/**
 * Shatter and regroup.
 *
 * A player that absorbs another player takes the impact: the merged body
 * breaks into pieces. The broken share comes from the impact energy, as in
 * the catastrophic disruption law of planetary collisions:
 *
 *   mu = m1 * m2 / (m1 + m2)                  reduced mass
 *   Q  = 0.5 * mu * v² / (m1 + m2)            impact energy per unit of mass
 *   broken fraction = 0.5 * Q / Q*            (largest remnant = 1 - 0.5 * Q / Q*)
 *
 * So a heavy prey or a fast collision breaks more; a gentle bite of a small
 * player breaks little or nothing. The pieces fly out, then steer back to the
 * owner. Anyone heavy enough can absorb a piece on the way. When the regroup
 * time ends, all surviving pieces rejoin the owner. During that time the
 * owner cannot absorb players, and its smaller core can be absorbed by
 * players that were too small before.
 */

/** Broken share (0..maxFraction) when mass `ma` absorbs mass `mb` at closing speed `speed`. */
export function shatterFraction(ma: number, mb: number, speed: number, cfg: GameConfig): number {
  const total = ma + mb;
  if (total <= 0) return 0;
  const mu = (ma * mb) / total;
  const q = (0.5 * mu * speed * speed) / total;
  return Math.min(cfg.shatter.maxFraction, (0.5 * q) / cfg.shatter.criticalSpecificEnergy);
}

const spawned: Neutral[] = [];

/**
 * Breaks `fraction` of player `p` off into pieces and droplets. `dirX/dirY`
 * is the impact direction (the prey's velocity relative to the absorber).
 * Mass and momentum are conserved. Returns false when the break is too small.
 */
export function shatterPlayer(world: World, p: Player, fraction: number, dirX: number, dirY: number, impactSpeed: number): boolean {
  const cfg = world.config;
  const s = cfg.shatter;
  if (!s.enabled || !p.alive || fraction <= 0) return false;
  const before = p.mass;
  const f = Math.min(fraction, s.maxFraction);
  const broken = Math.min(before * f, before - cfg.mass.min);
  if (broken < s.minBrokenMass) return false;

  const rng = world.rng;
  let nx = dirX;
  let ny = dirY;
  const len = Math.sqrt(nx * nx + ny * ny);
  if (len < 1e-9) {
    const a = rng.angle();
    nx = Math.cos(a);
    ny = Math.sin(a);
  } else {
    nx /= len;
    ny /= len;
  }

  // Piece masses: a geometric series, so a few big pieces and several small
  // ones that even a new player can absorb.
  const count = Math.round(s.minPieces + (s.maxPieces - s.minPieces) * (f / s.maxFraction));
  let sprayMass = broken * s.sprayFraction;
  const pieceTotal = broken - sprayMass;
  let weightSum = 0;
  for (let i = 0; i < count; i++) weightSum += Math.pow(s.pieceRatio, i);
  const pieces: number[] = [];
  for (let i = 0; i < count; i++) {
    const m = (pieceTotal * Math.pow(s.pieceRatio, i)) / weightSum;
    if (m < s.minPieceMass) sprayMass += m;
    else pieces.push(m);
  }

  p.mass = before - broken;
  p.regroupTimer = s.regroupTime;
  p.shatterMass = before;
  refreshPlayerDerived(world, p);

  const level = p.compressionLevel;
  const color = COLOR_PROGRESSION[Math.min(level, COLOR_PROGRESSION.length - 1)];
  const baseAngle = Math.atan2(ny, nx);
  const speed0 = s.scatterSpeed + impactSpeed * s.scatterImpactFactor;
  let px = 0;
  let py = 0;
  let movedMass = 0;
  spawned.length = 0;

  // The biggest piece continues in the impact direction; the others spread
  // around the body (golden angle), faster on the forward side.
  for (let i = 0; i < pieces.length; i++) {
    const m = pieces[i];
    const angle = baseAngle + i * 2.39996 + rng.range(-0.25, 0.25);
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    const forward = 0.5 + 0.5 * (dx * nx + dy * ny);
    const speed = speed0 * rng.range(0.8, 1.15) * (0.75 + 0.5 * forward);
    const r = Math.max(cfg.body.neutralMinRadius, playerRadius(m, level, cfg));
    const dist = p.radius + r + 2;
    const n = world.spawnFragment(p.x + dx * dist, p.y + dy * dist, dx * speed, dy * speed, m, r, p.id, s.regroupTime, color);
    spawned.push(n);
    px += m * dx * speed;
    py += m * dy * speed;
    movedMass += m;
  }

  // Small droplets spray forward: food for everyone around.
  if (sprayMass > 0) {
    const n = Math.max(1, Math.min(s.maxSprayDroplets, Math.floor(sprayMass / s.sprayDropletMass)));
    const each = sprayMass / n;
    const r = neutralRadius(each, cfg);
    for (let i = 0; i < n; i++) {
      const angle = baseAngle + rng.range(-1.6, 1.6);
      const dx = Math.cos(angle);
      const dy = Math.sin(angle);
      const speed = speed0 * rng.range(0.9, 1.6);
      const dist = p.radius + r + 2;
      const d = world.spawnDroplet(p.x + dx * dist, p.y + dy * dist, dx * speed, dy * speed, each, p.id, s.flyOutTime + 0.7, cfg.neutrals.dropletColor);
      spawned.push(d);
      px += each * dx * speed;
      py += each * dy * speed;
      movedMass += each;
    }
  }

  // Momentum: the debris as a whole moves with the body (its scatter has no
  // net drift), so the core is not thrown around by its own pieces.
  const driftX = movedMass > 0 ? px / movedMass : 0;
  const driftY = movedMass > 0 ? py / movedMass : 0;
  for (const e of spawned) {
    e.vx += p.vx - driftX;
    e.vy += p.vy - driftY;
  }
  spawned.length = 0;

  world.events.push({
    type: 'shatter',
    playerId: p.id,
    x: p.x,
    y: p.y,
    fraction: broken / before,
    brokenMass: broken,
    impactSpeed,
    nx,
    ny,
  });
  return true;
}

/**
 * Steers the shatter pieces back to their owners and rejoins the survivors
 * when the regroup time ends. Runs before integration (it only adds forces).
 */
export function updateFragments(world: World): void {
  const s = world.config.shatter;
  const list = world.fragments;
  if (list.length > 0) {
    const flight = Math.max(0.01, s.regroupTime - s.flyOutTime);
    let kept = 0;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (!n.alive || n.ownerId < 0) continue;
      const owner = world.getPlayer(n.ownerId);
      if (!owner || !owner.alive) {
        // The owner was absorbed or left: the piece is food now.
        world.releaseFragment(n);
        continue;
      }
      if (owner.regroupTimer <= 0) {
        rejoin(world, owner, n);
        continue;
      }
      list[kept++] = n;
      const u = (world.time - n.bornAt - s.flyOutTime) / flight;
      if (u <= 0) continue;
      const k = u > 1 ? 1 : u;
      let dx = owner.x - n.x;
      let dy = owner.y - n.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      dx /= d;
      dy /= d;
      // Seek the owner, and slow down close to it so the pieces do not hit it hard.
      const speed = Math.min(s.returnSpeed * (0.35 + 0.65 * k), 60 + d * 3);
      const steer = s.returnSteer * k * k;
      n.fx += (owner.vx + dx * speed - n.vx) * steer * n.mass;
      n.fy += (owner.vy + dy * speed - n.vy) * steer * n.mass;
    }
    list.length = kept;
  }

  for (const p of world.players) {
    if (p.shatterMass > 0 && p.regroupTimer <= 0 && p.alive) {
      world.events.push({ type: 'regroup', playerId: p.id, x: p.x, y: p.y, lost: Math.max(0, p.shatterMass - p.mass) });
      p.shatterMass = 0;
    }
  }
}

/** The regroup time is over: a surviving piece joins its owner where it is. */
function rejoin(world: World, owner: Player, n: Neutral): void {
  // The owner keeps its velocity: the piece arrives through the "liquid
  // bridge", not as an impact.
  owner.mass += n.mass;
  world.events.push({
    type: 'absorb',
    absorberId: owner.id,
    preyId: n.id,
    preyKind: n.kind,
    mass: n.mass,
    x: n.x,
    y: n.y,
    preyRadius: n.radius,
    preyColor: n.color,
  });
  world.removeEntity(n);
}
