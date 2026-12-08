import type { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { neutralRadius } from '../physics/MassModel';
import { crashKill, ignite } from './FireSystem';

/**
 * Flame rings (fire mode).
 *
 * A blazing player leaves a flame trail that lasts `fire.ring.trailTime` s.
 * When its path crosses its own trail, the loop closes and the area inside
 * explodes:
 *  - the food inside flies out from the center, and natural objects heavier
 *    than a crash piece break into pieces,
 *  - a lighter player inside (one the owner could absorb) breaks into pieces
 *    and dies, like a fireball hit,
 *  - a heavier player inside loses `heavyShare` of its mass as pieces and
 *    burns (a burn-immune one only loses the pieces).
 * The pieces of the players pop out, then fly to the player that made the
 * ring (`seek*`), so it collects them. The same protections as for a
 * fireball hit apply (spawn, shield, a blazing body). After a ring the trail
 * starts again only after
 * `cooldown` s. A loop must hold at least the area of a circle with radius
 * `minRadius`, so a tight wobble does not explode.
 */

const neighbors: number[] = [];
const polygon: number[] = [];
const caught: Entity[] = [];

/** Records the trails and closes the loops. Runs after the fire contacts, on the new positions. */
export function updateFlameRings(world: World, dt: number): void {
  const f = world.config.fire;
  const ring = f.ring;
  if (!f.enabled || !ring.enabled) return;
  const now = world.time;
  const step2 = ring.pointStep * ring.pointStep;
  const players = world.players;
  for (let i = 0; i < players.length; i++) {
    const p = players[i];
    if (p.ringCooldown > 0) p.ringCooldown = Math.max(0, p.ringCooldown - dt);
    const trail = p.trail;
    if (!p.alive || !p.blazing || p.ringCooldown > 0) {
      trail.length = 0;
      continue;
    }
    let drop = 0;
    while (drop < trail.length && trail[drop + 2] < now - ring.trailTime) drop += 3;
    if (drop > 0) trail.splice(0, drop);
    const n = trail.length;
    if (n >= 3) {
      const dx = p.x - trail[n - 3];
      const dy = p.y - trail[n - 2];
      if (dx * dx + dy * dy < step2) continue;
    }
    trail.push(p.x, p.y, now);
    if (findLoop(trail, Math.PI * ring.minRadius * ring.minRadius, p.radius + ring.closeReach, polygon)) {
      trail.length = 0;
      p.ringCooldown = ring.cooldown;
      explodeFlameRing(world, p, polygon);
    }
  }
}

/**
 * Checks the newest segment of `trail` (x, y, time triples) against the older
 * segments. The loop closes where the newest segment crosses an older one, or
 * where its end passes within `reach` of an older one (a near miss counts).
 * When the loop holds at least `minArea`, writes it into `out` (x, y pairs:
 * the closing point on the old segment, then the trail points after it) and
 * returns true. The newest loop that is big enough wins.
 */
export function findLoop(trail: readonly number[], minArea: number, reach: number, out: number[]): boolean {
  const m = trail.length / 3;
  if (m < 4) return false;
  const ax = trail[(m - 2) * 3];
  const ay = trail[(m - 2) * 3 + 1];
  const bx = trail[(m - 1) * 3];
  const by = trail[(m - 1) * 3 + 1];
  const rx = bx - ax;
  const ry = by - ay;
  const reach2 = reach > 0 ? reach * reach : -1;
  // Segment i joins points i and i + 1; segment m - 3 touches the newest one at point m - 2.
  for (let i = m - 4; i >= 0; i--) {
    const cx = trail[i * 3];
    const cy = trail[i * 3 + 1];
    const sx = trail[(i + 1) * 3] - cx;
    const sy = trail[(i + 1) * 3 + 1] - cy;
    const denom = rx * sy - ry * sx;
    const qx = cx - ax;
    const qy = cy - ay;
    const t = Math.abs(denom) < 1e-9 ? -1 : (qx * sy - qy * sx) / denom;
    const u = Math.abs(denom) < 1e-9 ? -1 : (qx * ry - qy * rx) / denom;
    let last: number;
    out.length = 0;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      out.push(ax + rx * t, ay + ry * t);
      last = m - 2;
    } else {
      // Near miss: the closest point of segment i to the newest point.
      const len2 = sx * sx + sy * sy;
      const k = len2 > 1e-9 ? Math.max(0, Math.min(1, ((bx - cx) * sx + (by - cy) * sy) / len2)) : 0;
      const px = cx + sx * k;
      const py = cy + sy * k;
      if ((bx - px) * (bx - px) + (by - py) * (by - py) > reach2) continue;
      out.push(px, py);
      last = m - 1;
    }
    for (let k = i + 1; k <= last; k++) out.push(trail[k * 3], trail[k * 3 + 1]);
    if (Math.abs(polygonArea(out)) >= minArea) return true;
  }
  return false;
}

/** Signed area of a polygon of x, y pairs (shoelace). */
export function polygonArea(poly: readonly number[]): number {
  let a = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 2) {
    const j = (i + 2) % n;
    a += poly[i] * poly[j + 1] - poly[j] * poly[i + 1];
  }
  return a / 2;
}

/** True when (x, y) is inside the polygon of x, y pairs (even-odd rule). */
export function insidePolygon(poly: readonly number[], x: number, y: number): boolean {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const xi = poly[i];
    const yi = poly[i + 1];
    const xj = poly[j];
    const yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** The loop `poly` (x, y pairs) of player `s` explodes. */
export function explodeFlameRing(world: World, s: Player, poly: readonly number[]): void {
  const cfg = world.config;
  const f = cfg.fire;
  const ring = f.ring;
  const area = polygonArea(poly);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let cx = 0;
  let cy = 0;
  const n = poly.length;
  for (let i = 0; i < n; i += 2) {
    const x = poly[i];
    const y = poly[i + 1];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const j = (i + 2) % n;
    const cross = x * poly[j + 1] - poly[j] * y;
    cx += (x + poly[j]) * cross;
    cy += (y + poly[j + 1]) * cross;
  }
  if (Math.abs(area) > 1e-6) {
    cx /= 6 * area;
    cy /= 6 * area;
  } else {
    cx = (minX + maxX) / 2;
    cy = (minY + maxY) / 2;
  }
  const points: number[] = new Array<number>(n);
  for (let i = 0; i < n; i++) points[i] = Math.round(poly[i]);
  world.events.push({ type: 'flameRing', playerId: s.id, x: cx, y: cy, radius: Math.sqrt(Math.abs(area) / Math.PI), points });

  const shield = cfg.repulsion.shield;
  const ratio = cfg.absorption.ratio;
  const types = cfg.neutrals.types.length;
  const rng = world.rng;
  const half = Math.max(maxX - minX, maxY - minY) / 2;
  // Collect first: removals and new pieces outside a step flush the world and move the indices.
  const count = world.hash.query((minX + maxX) / 2, (minY + maxY) / 2, half, neighbors);
  caught.length = 0;
  for (let k = 0; k < count; k++) {
    const e = world.entities[neighbors[k]];
    if (!e || !e.alive || e === s) continue;
    if (e.x < minX || e.x > maxX || e.y < minY || e.y > maxY || !insidePolygon(poly, e.x, e.y)) continue;
    caught.push(e);
  }
  for (const e of caught) {
    if (!e.alive) continue;
    const dx = e.x - cx;
    const dy = e.y - cy;
    const d = Math.sqrt(dx * dx + dy * dy);
    let nx: number;
    let ny: number;
    if (d > 1e-6) {
      nx = dx / d;
      ny = dy / d;
    } else {
      const a = rng.angle();
      nx = Math.cos(a);
      ny = Math.sin(a);
    }
    const flight = ring.blastSpeed * rng.range(0.7, 1.2);
    if (e.kind === Kind.Neutral) {
      const body = e as Neutral;
      // Natural objects heavier than a crash piece break; the rest flies out.
      if (body.typeIndex >= 0 && body.typeIndex < types && body.mass > f.crashPieceMass) breakNeutral(world, body, nx, ny, flight);
      else {
        body.vx += nx * flight;
        body.vy += ny * flight;
      }
      continue;
    }
    const t = e as Player;
    if (t.blazing || t.spawnProtection > 0 || (shield && t.repulseProtection > 0)) continue;
    // The pieces only pop out, then they fly to the owner of the ring.
    const pop = flight * ring.piecePop;
    if (s.mass >= t.mass * ratio) {
      if (!t.absorbProtected) crashKill(world, s, t, nx, ny, pop, s.id);
    } else {
      ignite(world, s, t, t.x, t.y, ring.heavyShare, nx, ny, pop, s.id, t.burnImmune <= 0);
    }
  }
}

/**
 * Flame ring pieces fly to the player that made the ring: after `seekDelay`
 * s they steer to it (full strength after `seekRamp` s more), until it
 * catches them, it dies, or `seekTime` ends; then they are plain food.
 * Anyone heavy enough can still eat them on the way. Runs before integration
 * (it only adds forces).
 */
export function updateRingPieces(world: World): void {
  const list = world.ringPieces;
  if (list.length === 0) return;
  const ring = world.config.fire.ring;
  const now = world.time;
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    if (!n.alive || n.seekId < 0) continue;
    const s = world.getPlayer(n.seekId);
    if (!s || !s.alive || now >= n.seekUntil) {
      n.seekId = -1;
      continue;
    }
    list[kept++] = n;
    const age = now - n.bornAt - ring.seekDelay;
    if (age <= 0) continue;
    const k = Math.min(1, age / ring.seekRamp);
    let dx = s.x - n.x;
    let dy = s.y - n.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    dx /= d;
    dy /= d;
    // Seek the owner of the ring; slower close to it, so a piece does not fly through it.
    const speed = Math.min(ring.seekSpeed, 80 + d * 4);
    const steer = ring.seekSteer * k;
    n.fx += (s.vx + dx * speed - n.vx) * steer * n.mass;
    n.fy += (s.vy + dy * speed - n.vy) * steer * n.mass;
  }
  list.length = kept;
}

/** A natural object in a flame ring breaks into food pieces that fly toward (nx, ny). */
function breakNeutral(world: World, body: Neutral, nx: number, ny: number, flight: number): void {
  const cfg = world.config;
  const f = cfg.fire;
  const pieces = Math.max(2, Math.min(f.crashMaxPieces, Math.round(body.mass / f.crashPieceMass)));
  const each = body.mass / pieces;
  const r = neutralRadius(each, cfg);
  const rng = world.rng;
  const base = Math.atan2(ny, nx);
  for (let i = 0; i < pieces; i++) {
    const a = base + rng.range(-1.2, 1.2);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const v = flight * rng.range(0.6, 1.1);
    const dist = Math.max(0, body.radius - r) * 0.7;
    world.spawnDroplet(body.x + dx * dist, body.y + dy * dist, body.vx + dx * v, body.vy + dy * v, each, -1, 0, body.color);
  }
  world.removeEntity(body);
}
