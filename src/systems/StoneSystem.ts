import type { GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { canAbsorb, heavyEnoughFor } from '../physics/CollisionSystem';
import { neutralRadius } from '../physics/MassModel';
import { refreshPlayerDerived } from './CompressionSystem';
import { shatterPlayer } from './ShatterSystem';

/**
 * Stone mode.
 *
 * Stone items lie in the arena. A player that touches one turns to stone for
 * `stone.duration` seconds (another item adds time). While it is stone:
 *  - it is faster (MovementSystem),
 *  - nobody can absorb it, and it does not shatter when it absorbs a player,
 *  - a hit on a body that it cannot absorb breaks pieces off that body. The
 *    broken share grows with the closing speed squared and with the stone's
 *    share of the mass:
 *
 *      Q = 0.5 * v² * ms / (ms + mt)      impact energy per unit of target mass
 *      broken share = Q / criticalEnergy
 *
 *    A hit player shatters (ShatterSystem): its pieces fly out and come back,
 *    and anyone heavy enough can take them meanwhile, the stone too. It cannot
 *    be absorbed for a moment, and it cannot break again until it regrouped.
 *    A heavy neutral object breaks into small food.
 */

/** A stone item slot. When it is taken it waits, then appears at another place. */
export interface StoneItem {
  x: number;
  y: number;
  active: boolean;
  /** Seconds until it appears again (while not active). */
  respawnIn: number;
  /** Counts the appearances, so the renderer can play an effect for a new one. */
  serial: number;
}

/** Broken share (0..1) of a body of mass `mt` that a stone of mass `ms` hits at closing speed `speed`. */
export function stoneHitFraction(ms: number, mt: number, speed: number, cfg: GameConfig): number {
  const total = ms + mt;
  if (total <= 0 || speed <= 0) return 0;
  const share = Math.max(ms / total, cfg.stone.minMassShare);
  const q = 0.5 * speed * speed * share;
  return Math.min(1, q / cfg.stone.criticalEnergy);
}

/** Places all stone items (call once when the arena is filled). */
export function populateStoneItems(world: World): void {
  const st = world.config.stone;
  world.stoneItems.length = 0;
  if (!st.enabled) return;
  for (let i = 0; i < st.itemCount; i++) {
    const item: StoneItem = { x: 0, y: 0, active: true, respawnIn: 0, serial: 0 };
    placeItem(world, item);
    world.stoneItems.push(item);
  }
}

/** A place away from the walls and from the players. */
function placeItem(world: World, item: StoneItem): void {
  const { width, height } = world.config.world;
  const rng = world.rng;
  const margin = 220;
  let x = width / 2;
  let y = height / 2;
  for (let attempt = 0; attempt < 8; attempt++) {
    x = rng.range(margin, width - margin);
    y = rng.range(margin, height - margin);
    let ok = true;
    for (const p of world.players) {
      const r = p.radius + 260;
      if ((p.x - x) ** 2 + (p.y - y) ** 2 < r * r) {
        ok = false;
        break;
      }
    }
    if (ok) break;
  }
  item.x = x;
  item.y = y;
  item.active = true;
  item.serial++;
}

/** Pickups and respawns of the stone items. Runs after absorption. */
export function updateStoneItems(world: World, dt: number): void {
  const st = world.config.stone;
  for (const item of world.stoneItems) {
    if (!item.active) {
      item.respawnIn -= dt;
      if (item.respawnIn <= 0) placeItem(world, item);
      continue;
    }
    for (const p of world.players) {
      if (!p.alive) continue;
      const r = p.radius + st.itemRadius;
      if ((p.x - item.x) ** 2 + (p.y - item.y) ** 2 >= r * r) continue;
      item.active = false;
      item.respawnIn = st.respawnDelay;
      const wasStone = p.stoneTimer > 0;
      p.stoneTimer = Math.min(st.maxTime, p.stoneTimer + st.duration);
      if (!wasStone) world.events.push({ type: 'stone', playerId: p.id, x: item.x, y: item.y, on: true });
      break;
    }
  }
}

/** Counts down the stone timers; call once per tick with the other timers. */
export function updateStoneTimers(world: World, dt: number): void {
  for (const p of world.players) {
    if (p.hitProtection > 0) p.hitProtection = Math.max(0, p.hitProtection - dt);
    if (p.stoneTimer > 0) {
      p.stoneTimer = Math.max(0, p.stoneTimer - dt);
      if (p.stoneTimer === 0) world.events.push({ type: 'stone', playerId: p.id, x: p.x, y: p.y, on: false });
    }
  }
}

const neighbors: number[] = [];

/**
 * Stone hits on the new positions, before the collision response removes the
 * closing speed. Only bodies the stone cannot absorb break: lighter ones are
 * absorbed as usual.
 */
export function applyStoneHits(world: World): void {
  const cfg = world.config;
  const st = cfg.stone;
  const ratio = cfg.absorption.ratio;
  const players = world.players;
  const types = cfg.neutrals.types.length;

  for (let i = 0; i < players.length; i++) {
    const s = players[i];
    if (s.stoneTimer <= 0 || !s.alive) continue;

    for (let j = 0; j < players.length; j++) {
      const t = players[j];
      if (t === s || !t.alive || t.stoneTimer > 0) continue;
      if (t.regroupTimer > 0 || t.hitProtection > 0) continue;
      if (canAbsorb(s, t, ratio)) continue;
      const hit = closing(s, t);
      if (!hit || hit.speed < st.minHitSpeed) continue;
      const share = Math.min(cfg.shatter.maxFraction, stoneHitFraction(s.mass, t.mass, hit.speed, cfg));
      const before = t.mass;
      const broke = st.freePieces
        ? breakPlayer(world, t, share, hit.nx, hit.ny, hit.speed)
        : shatterPlayer(world, t, share, hit.nx, hit.ny, hit.speed);
      if (broke) {
        t.hitProtection = st.hitProtection;
        smashEvent(world, s, t.id, Kind.Player, t.x, t.y, hit.nx, hit.ny, before - t.mass, hit.speed);
      }
    }

    const count = world.hash.query(s.x, s.y, s.radius + 70, neighbors);
    for (let k = 0; k < count; k++) {
      const e = world.entities[neighbors[k]];
      if (!e || e.kind !== Kind.Neutral || !e.alive) continue;
      const n = e as Neutral;
      // Natural objects only: not droplets or the pieces of a player.
      if (n.typeIndex < 0 || n.typeIndex >= types) continue;
      if (n.mass < st.minBreakMass || heavyEnoughFor(s, n, cfg)) continue;
      const hit = closing(s, n);
      if (!hit || hit.speed < st.minHitSpeed) continue;
      breakNeutral(world, s, n, stoneHitFraction(s.mass, n.mass, hit.speed, cfg), hit.nx, hit.ny, hit.speed);
    }
  }
}

const hitScratch = { nx: 0, ny: 0, speed: 0 };

/** Contact normal (from a to b) and closing speed along it, or null when the bodies do not touch. */
function closing(a: Player, b: { x: number; y: number; vx: number; vy: number; radius: number }): typeof hitScratch | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const rs = a.radius + b.radius;
  const d2 = dx * dx + dy * dy;
  if (d2 >= rs * rs || d2 < 1e-8) return null;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const ny = dy / d;
  hitScratch.nx = nx;
  hitScratch.ny = ny;
  hitScratch.speed = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
  return hitScratch;
}

/**
 * `stone.freePieces`: breaks `share` of player `t` off as free food that flies
 * away from the stone. The player can take it back only after a while.
 */
function breakPlayer(world: World, t: Player, share: number, nx: number, ny: number, speed: number): boolean {
  const cfg = world.config;
  const st = cfg.stone;
  const broken = Math.min(t.mass * share, t.mass - cfg.mass.min);
  if (broken < cfg.shatter.minBrokenMass) return false;
  t.mass -= broken;
  refreshPlayerDerived(world, t);
  const pieces = Math.max(4, Math.min(20, Math.round(broken / st.pieceMass)));
  const each = broken / pieces;
  const r = neutralRadius(each, cfg);
  const rng = world.rng;
  const base = Math.atan2(ny, nx);
  const flight = st.pieceSpeed + speed * 0.35;
  for (let i = 0; i < pieces; i++) {
    const a = base + rng.range(-1.6, 1.6);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const v = flight * rng.range(0.6, 1.2);
    const dist = t.radius + r + 2;
    world.spawnDroplet(t.x + dx * dist, t.y + dy * dist, t.vx + dx * v, t.vy + dy * v, each, t.id, st.freePieceImmune, t.color);
  }
  return true;
}

/** Breaks `share` of a neutral object into food pieces that fly away from the stone. */
function breakNeutral(world: World, s: Player, n: Neutral, share: number, nx: number, ny: number, speed: number): void {
  const cfg = world.config;
  const st = cfg.stone;
  let broken = n.mass * share;
  if (broken < st.pieceMass) return;
  // Too little left: the whole object breaks.
  if (n.mass - broken < st.minBreakMass * 0.5) broken = n.mass;
  const pieces = Math.max(2, Math.min(st.maxPieces, Math.round(broken / st.pieceMass)));
  const each = broken / pieces;
  const r = neutralRadius(each, cfg);
  const rng = world.rng;
  const base = Math.atan2(ny, nx);
  const flight = st.pieceSpeed + speed * 0.3;
  for (let i = 0; i < pieces; i++) {
    const a = base + rng.range(-1.4, 1.4);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const v = flight * rng.range(0.55, 1.15);
    const dist = Math.max(0, n.radius - r) * 0.7;
    world.spawnDroplet(n.x + dx * dist, n.y + dy * dist, n.vx + dx * v, n.vy + dy * v, each, -1, 0, n.color);
  }
  const x = n.x;
  const y = n.y;
  if (broken >= n.mass) {
    world.removeEntity(n);
  } else {
    n.mass -= broken;
    n.radius = neutralRadius(n.mass, cfg);
  }
  smashEvent(world, s, n.id, Kind.Neutral, x, y, nx, ny, broken, speed);
}

function smashEvent(world: World, s: Player, targetId: number, targetKind: Kind, x: number, y: number, nx: number, ny: number, brokenMass: number, speed: number): void {
  world.events.push({ type: 'smash', playerId: s.id, targetId, targetKind, x, y, nx, ny, brokenMass, speed });
}
