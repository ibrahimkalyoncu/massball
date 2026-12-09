import type { GameEvent } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { neutralRadius } from '../physics/MassModel';
import { crashKill, ignite } from './FireSystem';

/**
 * Flame rings and their fireballs (fire mode).
 *
 * A blazing player leaves a flame trail that lasts `fire.ring.trailTime` s.
 * When its path crosses its own trail (or passes within `closeReach` of it),
 * the loop closes and the area becomes a fireball: a circle at the center of
 * the loop with the same area (at least `minRadius`). The fireball counts
 * down `fuse` s (the 'fireball' events: 3, 2, 1), then it explodes.
 *  - Trap: a player whose center is inside the fireball when it forms cannot
 *    leave it until the blast. A wall at the circle edge keeps its body
 *    inside (applyFireballWalls). The owner and a player with spawn
 *    protection are never trapped (they move freely). The wall also keeps
 *    the players outside out: nobody can come into a fireball.
 *  - Blast: each player within `blastReach` fireball radii of the center
 *    loses a share of its mass as pieces: the full share inside the fireball
 *    (blastShare: more for a bigger fireball), less with the distance
 *    outside, 0 at the blast edge (blastFalloff). A player inside that the
 *    owner could absorb breaks into pieces and dies instead. A body that
 *    touches the fireball catches fire (a burn-immune one only loses the
 *    pieces).
 *  - A trapped player always gets the full blast: no shield, flame or other
 *    protection saves it.
 *  - The food inside flies out from the center, and natural objects heavier
 *    than a crash piece break into pieces.
 * The pieces of the players pop out, then fly to the owner (`seek*`), so it
 * collects them. If the owner died meanwhile, the pieces are plain food and
 * nobody dies. For a player that is not trapped, the same protections as for
 * a fireball hit keep it out of the blast (spawn, the shield after a push, a
 * blazing body), and the protections against absorption keep it alive (it
 * loses its share instead). After a ring
 * the trail starts again only after `cooldown` s. A loop must hold at least
 * the area of a circle with radius `minRadius`, so a tight wobble does not
 * count.
 */

/** A fireball of a closed flame ring that counts down to its blast. */
export interface Fireball {
  id: number;
  /** The player that closed the ring. It can die before the blast. */
  owner: Player;
  x: number;
  y: number;
  radius: number;
  /** Radius of the blast. */
  reach: number;
  /** World time of the blast. */
  explodeAt: number;
  /** The countdown number of the last 'fireball' event. */
  count: number;
  /** Players that cannot leave the fireball until the blast. */
  trapped: Player[];
  /** Players inside when it formed that are not trapped (the owner, spawn protection): no wall for them. */
  free: Player[];
  /**
   * For each trapped player: how far from the center its center can go. It
   * starts where the player was when the fireball formed and closes in as the
   * player moves inward, until the whole body is inside.
   */
  limits: number[];
}

/** Share of the outward speed that a trapped player keeps when it hits the wall (it bounces back). */
const WALL_BOUNCE = 0.3;
/** Blast shares below this do nothing (a player at the far edge of the blast). */
const MIN_HIT_SHARE = 0.01;
/** Time slack (s) for the countdown and the blast. */
const EPS = 1e-6;

const neighbors: number[] = [];
const polygon: number[] = [];
const caught: Entity[] = [];

/**
 * Counts down the fireballs and explodes them, records the trails and closes
 * the loops. Runs after the fire contacts, on the new positions.
 */
export function updateFlameRings(world: World, dt: number): void {
  updateFireballs(world);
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
      formFireball(world, p, polygon);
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

/**
 * Share of its mass that a player inside a fireball of `radius` loses at the
 * blast: `smallShare` at `minRadius`, up to `bigShare` at `bigRadius`.
 */
export function blastShare(radius: number, ring: GameConfig['fire']['ring']): number {
  const span = ring.bigRadius - ring.minRadius;
  const k = span > 0 ? Math.max(0, Math.min(1, (radius - ring.minRadius) / span)) : 1;
  return ring.smallShare + (ring.bigShare - ring.smallShare) * k;
}

/**
 * Part of the full blast share at distance `d` from the center: 1 inside the
 * fireball (`radius`), then the square of the distance left to the blast edge
 * (`reach`), so it falls fast near the fireball and slowly to 0 at the edge.
 */
export function blastFalloff(d: number, radius: number, reach: number): number {
  if (d <= radius) return 1;
  if (d >= reach) return 0;
  const u = (reach - d) / (reach - radius);
  return u * u;
}

/** True when the blast cannot hurt player `t` that is not trapped (spawn protection, the shield after a push, a blazing body). */
function fireproof(t: Player, shield: boolean): boolean {
  return t.blazing || t.spawnProtection > 0 || (shield && t.repulseProtection > 0);
}

/**
 * The loop `poly` (x, y pairs) of player `s` becomes a fireball. It traps the
 * players inside and counts down `fuse` s; with `fuse` 0 it explodes at once.
 */
export function formFireball(world: World, s: Player, poly: readonly number[]): Fireball {
  const cfg = world.config;
  const ring = cfg.fire.ring;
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
  const loopRadius = Math.sqrt(Math.abs(area) / Math.PI);
  world.events.push({ type: 'flameRing', playerId: s.id, x: cx, y: cy, radius: loopRadius, points });

  const radius = Math.max(ring.minRadius, loopRadius);
  const fuse = Math.max(0, ring.fuse);
  const b: Fireball = {
    id: ++world.fireballSerial,
    owner: s,
    x: cx,
    y: cy,
    radius,
    reach: radius * Math.max(1, ring.blastReach),
    explodeAt: world.time + fuse,
    count: Math.ceil(fuse - EPS),
    trapped: [],
    free: [],
    limits: [],
  };
  if (fuse <= 0) {
    explodeFireball(world, b);
    return b;
  }
  for (const t of world.players) {
    if (!t.alive) continue;
    const d = Math.hypot(t.x - cx, t.y - cy);
    if (d >= radius) continue;
    if (t === s || t.spawnProtection > 0) {
      b.free.push(t);
      continue;
    }
    b.trapped.push(t);
    b.limits.push(Math.max(radius - t.radius, d));
  }
  world.fireballs.push(b);
  announce(world, b, fuse);
  return b;
}

/** The 'fireball' event: the countdown shows Math.ceil(`left`). */
function announce(world: World, b: Fireball, left: number): void {
  const trapped: number[] = [];
  for (const t of b.trapped) if (t.alive) trapped.push(t.id);
  world.events.push({ type: 'fireball', id: b.id, playerId: b.owner.id, x: b.x, y: b.y, radius: b.radius, reach: b.reach, left, trapped });
}

/** Counts the fireballs down and explodes those whose fuse has burned. */
function updateFireballs(world: World): void {
  const list = world.fireballs;
  if (list.length === 0) return;
  const now = world.time;
  let kept = 0;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const left = b.explodeAt - now;
    if (left <= EPS) {
      explodeFireball(world, b);
      continue;
    }
    list[kept++] = b;
    const count = Math.ceil(left - EPS);
    if (count < b.count) {
      b.count = count;
      announce(world, b, left);
    }
  }
  list.length = kept;
}

/**
 * The trapped players cannot leave their fireball: a player that goes past
 * its limit goes back to it and bounces off a little. The players outside
 * cannot come in: a body that touches the fireball goes back out to its
 * edge and bounces off. Runs after the collisions and the shields, so
 * nothing pushes a trapped player out or another player in.
 */
export function applyFireballWalls(world: World): void {
  const list = world.fireballs;
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    const trapped = b.trapped;
    for (let k = 0; k < trapped.length; k++) {
      const t = trapped[k];
      if (!t.alive) continue;
      const dx = t.x - b.x;
      const dy = t.y - b.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      // The wall closes in as the player moves inward, until its body is inside.
      const limit = Math.max(0, b.radius - t.radius, Math.min(b.limits[k], d));
      b.limits[k] = limit;
      if (d <= limit || d < 1e-6) continue;
      const nx = dx / d;
      const ny = dy / d;
      t.x = b.x + nx * limit;
      t.y = b.y + ny * limit;
      const vn = t.vx * nx + t.vy * ny;
      if (vn > 0) {
        t.vx -= nx * vn * (1 + WALL_BOUNCE);
        t.vy -= ny * vn * (1 + WALL_BOUNCE);
      }
    }
    // Nobody comes in from outside.
    const players = world.players;
    for (let k = 0; k < players.length; k++) {
      const p = players[k];
      if (!p.alive || trapped.includes(p) || b.free.includes(p)) continue;
      const dx = p.x - b.x;
      const dy = p.y - b.y;
      const edge = b.radius + p.radius;
      const d2 = dx * dx + dy * dy;
      if (d2 >= edge * edge) continue;
      const d = Math.sqrt(d2);
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      p.x = b.x + nx * edge;
      p.y = b.y + ny * edge;
      const vn = p.vx * nx + p.vy * ny;
      if (vn < 0) {
        p.vx -= nx * vn * (1 + WALL_BOUNCE);
        p.vy -= ny * vn * (1 + WALL_BOUNCE);
      }
    }
  }
}

/** Fireball `b` explodes (see the rules at the top). It does not remove `b` from world.fireballs. */
export function explodeFireball(world: World, b: Fireball): void {
  const cfg = world.config;
  const f = cfg.fire;
  const ring = f.ring;
  const s = b.owner;
  // A dead owner collects nothing and kills nobody.
  const owned = s.alive;
  const seekId = owned ? s.id : -1;
  const R = b.radius;
  const reach = b.reach;
  const full = blastShare(R, ring);
  const blast: Extract<GameEvent, { type: 'fireballBlast' }> = {
    type: 'fireballBlast',
    id: b.id,
    playerId: s.id,
    x: b.x,
    y: b.y,
    radius: R,
    reach,
    hits: 0,
    kills: 0,
  };
  world.events.push(blast);

  const shield = cfg.repulsion.shield;
  const ratio = cfg.absorption.ratio;
  const types = cfg.neutrals.types.length;
  const rng = world.rng;
  // Collect first: removals and new pieces outside a step flush the world and move the indices.
  const count = world.hash.query(b.x, b.y, reach, neighbors);
  caught.length = 0;
  for (let k = 0; k < count; k++) {
    const e = world.entities[neighbors[k]];
    if (!e || !e.alive || e === s) continue;
    const dx = e.x - b.x;
    const dy = e.y - b.y;
    const limit = e.kind === Kind.Neutral ? R : reach;
    if (dx * dx + dy * dy >= limit * limit) continue;
    caught.push(e);
  }
  for (const e of caught) {
    if (!e.alive) continue;
    const dx = e.x - b.x;
    const dy = e.y - b.y;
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
    // A trapped player cannot escape the blast: no protection counts.
    const held = b.trapped.includes(t);
    if (!held && fireproof(t, shield)) continue;
    // The pieces only pop out, then they fly to the owner of the ring.
    const pop = flight * ring.piecePop;
    if (d <= R && owned && s.mass >= t.mass * ratio && (held || !t.absorbProtected)) {
      // Inside, and light enough for the owner: it breaks and dies.
      crashKill(world, s, t, nx, ny, pop, seekId);
      blast.hits++;
      blast.kills++;
      continue;
    }
    const share = held ? full : full * blastFalloff(d, R, reach);
    if (share < MIN_HIT_SHARE) continue;
    // A body that touches the fireball catches fire.
    const burn = t.burnImmune <= 0 && d < R + t.radius;
    ignite(world, s, t, t.x, t.y, share, nx, ny, pop, seekId, burn);
    blast.hits++;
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

/** A natural object in a fireball breaks into food pieces that fly toward (nx, ny). */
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
