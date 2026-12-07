import type { World } from '../core/World';
import type { GameConfig } from '../core/GameConfig';
import { Kind, type Entity } from '../entities/Entity';
import { FRAGMENT_TYPE, type Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';

const neighbors: number[] = [];
let corrX = new Float64Array(1024);
let corrY = new Float64Array(1024);

/**
 * True if `a` can absorb player or neutral `b` right now. A player that is
 * regrouping after a shatter cannot absorb players.
 */
export function canAbsorb(a: Player, b: Entity, ratio: number): boolean {
  if (a.mass < b.mass * ratio) return false;
  if (b.kind === Kind.Player) {
    if (a.spawnProtection > 0 || a.regroupTimer > 0) return false;
    if ((b as Player).absorbProtected) return false;
  }
  return true;
}

/**
 * True if player `a` is heavy enough to absorb neutral body `n`. Neutral
 * objects need `absorption.neutralRatio` (0 = any size). A shatter piece that
 * still belongs to another player is a part of that player: it needs `ratio`.
 */
export function heavyEnoughFor(a: Player, n: Entity, cfg: GameConfig): boolean {
  const ownedByOther = (n as Neutral).typeIndex === FRAGMENT_TYPE && n.ownerId >= 0 && n.ownerId !== a.id;
  return a.mass >= n.mass * (ownedByOther ? cfg.absorption.ratio : cfg.absorption.neutralRatio);
}

/**
 * Soft contact between bodies that cannot absorb each other: overlap is
 * removed gradually (position correction) and the approaching velocity is
 * removed with a small restitution. Position corrections are summed first and
 * applied together at the end.
 */
export function resolveCollisions(world: World): void {
  const cfg = world.config;
  const entities = world.entities;
  const players = world.players;
  const ratio = cfg.absorption.ratio;
  const stiffness = cfg.collision.stiffness;
  const restitution = cfg.collision.restitution;

  if (corrX.length < entities.length) {
    corrX = new Float64Array(entities.length * 2);
    corrY = new Float64Array(entities.length * 2);
  }
  const touched: number[] = [];

  const separate = (a: Entity, b: Entity): void => {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    const rs = a.radius + b.radius;
    let d2 = dx * dx + dy * dy;
    if (d2 >= rs * rs) return;
    if (d2 < 1e-8) {
      dx = 1;
      dy = 0;
      d2 = 1;
    }
    const d = Math.sqrt(d2);
    const nx = dx / d;
    const ny = dy / d;
    const overlap = rs - d;
    const total = a.mass + b.mass;
    const wa = b.mass / total;
    const wb = a.mass / total;
    const push = overlap * stiffness;
    if (corrX[a.index] === 0 && corrY[a.index] === 0) touched.push(a.index);
    if (corrX[b.index] === 0 && corrY[b.index] === 0) touched.push(b.index);
    corrX[a.index] -= nx * push * wa;
    corrY[a.index] -= ny * push * wa;
    corrX[b.index] += nx * push * wb;
    corrY[b.index] += ny * push * wb;

    const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    if (vn < 0) {
      const j = (-(1 + restitution) * vn) / (1 / a.mass + 1 / b.mass);
      a.vx -= (nx * j) / a.mass;
      a.vy -= (ny * j) / a.mass;
      b.vx += (nx * j) / b.mass;
      b.vy += (ny * j) / b.mass;
    }
  };

  // Player against player.
  for (let i = 0; i < players.length; i++) {
    const a = players[i];
    for (let j = i + 1; j < players.length; j++) {
      const b = players[j];
      if (canAbsorb(a, b, ratio) || canAbsorb(b, a, ratio)) continue;
      separate(a, b);
    }
  }

  // Player against neutral bodies that are too heavy to absorb.
  for (let i = 0; i < players.length; i++) {
    const a = players[i];
    const count = world.hash.query(a.x, a.y, a.radius + 70, neighbors);
    for (let k = 0; k < count; k++) {
      const n = entities[neighbors[k]];
      if (n.kind !== Kind.Neutral || !n.alive) continue;
      if (heavyEnoughFor(a, n, cfg)) continue;
      if (n.ownerId === a.id && n.ownerImmune > 0) continue;
      separate(a, n);
    }
  }

  // Heavy neutral objects against other neutral objects, so food does not
  // stack up inside them.
  const heavy = cfg.collision.heavyNeutralMass;
  for (let i = 0; i < entities.length; i++) {
    const a = entities[i];
    if (a.kind !== Kind.Neutral || a.mass < heavy) continue;
    const count = world.hash.query(a.x, a.y, a.radius + 40, neighbors);
    for (let k = 0; k < count; k++) {
      const b = entities[neighbors[k]];
      if (b === a || b.kind !== Kind.Neutral) continue;
      if (b.mass >= heavy && b.id < a.id) continue; // each heavy pair once
      separate(a, b);
    }
  }

  for (let k = 0; k < touched.length; k++) {
    const idx = touched[k];
    const e = entities[idx];
    e.x += corrX[idx];
    e.y += corrY[idx];
    corrX[idx] = 0;
    corrY[idx] = 0;
  }
}
