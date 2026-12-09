import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { neutralRadius } from '../physics/MassModel';
import { refreshPlayerDerived } from './CompressionSystem';

/**
 * Fire mode.
 *
 * A player that moves faster than `fire.igniteSpeed` heats up. After
 * `heatUpTime` s (longer when it is only just faster) it catches fire (it blazes). The speed is absolute: light
 * players reach it with boost, heavy players are slower and reach it only
 * seldom (for example when a giant's gravity pulls them). A trapped player
 * (players that can absorb it pull it harder than its own thrust) that
 * boosts also heats up, at any speed, and catches fire after `wellHeatTime`
 * s: boost lights the escape. Nobody can trap the biggest player, so it does
 * not get this. While it blazes:
 *  - nobody can absorb it (Player.absorbProtected), and no gravity pulls it
 *    (`ignoreGravity`): it flies straight,
 *  - it crashes the players it hits instead of absorbing them. A lighter
 *    player (one it could absorb) breaks into pieces and dies. A heavier one
 *    loses `crashShare` of its mass as pieces at once, then it burns for
 *    `burnTime` s and loses `burnRate` of its mass per second as embers that
 *    fly out of its gravity well. Anyone can eat pieces and embers at once;
 *    the hit player can take them back only after `emberImmune` s. Pieces
 *    and embers lighter than `dustMass` burn away: their mass goes back to
 *    the arena.
 * Boost heats every player the same: after `boostIgniteTime` s of boost it
 * catches fire, whatever its mass and speed (a heavy, slow player too). A
 * blazing player that holds boost keeps its flame (`boostKeepsFlame`). When
 * it lets go and slows down, the flame burns down and goes out after
 * `burnOutTime` s (speed fills it again). Heat that did not ignite yet goes
 * in `coolDownTime` s.
 */

/** Heat and flame from the speed after integration. Runs before the contacts. */
export function updateHeat(world: World, dt: number): void {
  const f = world.config.fire;
  for (const p of world.players) {
    if (!f.enabled) {
      p.heat = 0;
      p.blazing = false;
      continue;
    }
    // A blazing player that holds boost keeps its flame.
    if (p.blazing && p.boosting && f.boostKeepsFlame) {
      p.heat = 1;
      continue;
    }
    // Boost: on fire after boostIgniteTime s, the same for every player.
    if (p.boosting && f.boostIgniteTime > 0) {
      p.heat = Math.min(1, p.heat + dt / f.boostIgniteTime);
      if (!p.blazing && p.heat >= 1 - 1e-9) {
        p.heat = 1;
        p.blazing = true;
        world.events.push({ type: 'fire', playerId: p.id, x: p.x, y: p.y, on: true });
      }
      continue;
    }
    const speedOver = Math.sqrt(p.vx * p.vx + p.vy * p.vy) - f.igniteSpeed;
    // Thrown by a push: the speed neither heats it nor lets the flame burn down.
    const over = p.pushedTimer > 0 ? Math.min(0, speedOver) : speedOver;
    // Boost against a predator's pull that traps the player heats up too, at any speed: boost lights the escape.
    const strain = p.boosting && p.trapped;
    if (over >= 0 || strain) {
      const rate = (over > 0 ? Math.min(1, over / f.heatSpread) / f.heatUpTime : 0) + (strain ? 1 / f.wellHeatTime : 0);
      p.heat = Math.min(1, p.heat + rate * dt);
    }
    // A flame burns down slowly; heat that did not ignite yet goes fast.
    else p.heat = Math.max(0, p.heat - dt / (p.blazing ? f.burnOutTime : f.coolDownTime));
    if (!p.blazing && p.heat >= 1) {
      p.blazing = true;
      world.events.push({ type: 'fire', playerId: p.id, x: p.x, y: p.y, on: true });
    } else if (p.blazing && p.heat <= 0) {
      p.blazing = false;
      world.events.push({ type: 'fire', playerId: p.id, x: p.x, y: p.y, on: false });
    }
  }
}

/**
 * A blazing player crashes the players it touches: a lighter one (that it
 * could absorb) breaks into pieces and dies; a heavier one loses a share as
 * pieces and burns. Runs before absorption, which skips blazing players.
 */
export function applyFireContacts(world: World): void {
  if (!world.config.fire.enabled) return;
  const cfg = world.config;
  const ratio = cfg.absorption.ratio;
  const shield = cfg.repulsion.shield;
  const players = world.players;
  for (let i = 0; i < players.length; i++) {
    const s = players[i];
    if (!s.blazing || !s.alive) continue;
    for (let j = 0; j < players.length; j++) {
      const t = players[j];
      // A shield (after a push) keeps every fireball out.
      if (t === s || !t.alive || t.blazing || t.spawnProtection > 0 || (shield && t.repulseProtection > 0)) continue;
      const lighter = s.mass >= t.mass * ratio;
      if (lighter ? t.absorbProtected : t.burnTimer > 0 || t.burnImmune > 0) continue;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const reach = s.radius + t.radius + 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= reach * reach) continue;
      const d = Math.sqrt(d2);
      const nx = d > 1e-6 ? dx / d : 1;
      const ny = d > 1e-6 ? dy / d : 0;
      const flight = world.config.fire.crashPieceSpeed + Math.max(0, (s.vx - t.vx) * nx + (s.vy - t.vy) * ny) * 0.3;
      if (lighter) crashKill(world, s, t, nx, ny, flight);
      else {
        const k = s.radius / Math.max(d, 1e-6);
        ignite(world, s, t, s.x + dx * k, s.y + dy * k, cfg.fire.crashShare, nx, ny, flight);
      }
    }
  }
}

/**
 * Sets player `t` on fire (`s` did it, at the point x, y) and breaks `share`
 * of its mass off as pieces that fly toward (nx, ny) at about `flight`.
 * `seekId` >= 0: the pieces then fly to that player (flame ring). `burn`
 * false: only the pieces break off, the player does not catch fire.
 */
export function ignite(world: World, s: Player, t: Player, x: number, y: number, share: number, nx: number, ny: number, flight: number, seekId = -1, burn = true): void {
  const f = world.config.fire;
  if (burn) {
    t.burnTimer = f.burnTime;
    world.events.push({ type: 'burn', playerId: s.id, targetId: t.id, x, y });
  }
  const broken = Math.min(t.mass * share, t.mass - world.config.mass.min);
  if (broken <= 0) return;
  t.mass -= broken;
  refreshPlayerDerived(world, t);
  const dust = scatterPieces(world, t, broken, nx, ny, 1.4, 1, flight, seekId);
  world.events.push({ type: 'crash', playerId: s.id, targetId: t.id, x, y, nx, ny, mass: broken, dust, killed: false, color: t.color });
}

/**
 * The whole lighter player `t` breaks into pieces that fly mostly toward
 * (nx, ny): it dies. `s` killed it. `seekId` >= 0: the pieces then fly to
 * that player (flame ring).
 */
export function crashKill(world: World, s: Player, t: Player, nx: number, ny: number, flight: number, seekId = -1): void {
  const f = world.config.fire;
  const mass = t.mass;
  const dust = scatterPieces(world, t, mass, nx, ny, 2.4, f.crashMinPieces, flight, seekId);
  world.events.push({ type: 'crash', playerId: s.id, targetId: t.id, x: t.x, y: t.y, nx, ny, mass, dust, killed: true, color: t.color });
  world.removeEntity(t);
  world.onPlayerKilled(t, s, 'crashed');
}

/**
 * Breaks `mass` off player `t` as pieces that fly toward (nx, ny) (spread
 * `spread` rad to each side) at about `flight`. Pieces lighter than
 * `fire.dustMass` burn away instead: their mass goes to the arena pool
 * (not flame ring pieces: they become fewer, bigger pieces).
 * `seekId` >= 0: the pieces fly to that player after the blast
 * (FlameRingSystem.updateRingPieces). Returns the burned (dust) mass.
 */
function scatterPieces(world: World, t: Player, mass: number, nx: number, ny: number, spread: number, fewest: number, flight: number, seekId = -1): number {
  const cfg = world.config;
  const f = cfg.fire;
  let pieces = Math.max(fewest, Math.min(f.crashMaxPieces, Math.round(mass / f.crashPieceMass)));
  // Flame ring pieces never burn away: the owner collects all of them (fewer, bigger pieces).
  if (seekId >= 0 && mass / pieces < f.dustMass) pieces = Math.max(1, Math.floor(mass / f.dustMass));
  const each = mass / pieces;
  if (each < f.dustMass && seekId < 0) {
    world.arenaMassPool += mass;
    return mass;
  }
  const r = neutralRadius(each, cfg);
  const rng = world.rng;
  const base = Math.atan2(ny, nx);
  for (let i = 0; i < pieces; i++) {
    const a = base + rng.range(-spread, spread);
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    const v = flight * rng.range(0.6, 1.2);
    const dist = t.radius * 0.6 + r;
    const n = world.spawnDroplet(t.x + dx * dist, t.y + dy * dist, t.vx + dx * v, t.vy + dy * v, each, t.id, f.emberImmune, t.color);
    if (seekId >= 0) {
      n.seekId = seekId;
      n.seekUntil = world.time + f.ring.seekTime;
      world.ringPieces.push(n);
    }
  }
  return 0;
}

/** Burning players lose mass as embers; counts down the burn timers. Runs before compression. */
export function updateBurning(world: World, dt: number): void {
  const cfg = world.config;
  const f = cfg.fire;
  for (const p of world.players) {
    if (p.burnImmune > 0) p.burnImmune = Math.max(0, p.burnImmune - dt);
    if (p.burnTimer <= 0 || !p.alive) continue;
    p.burnTimer = Math.max(0, p.burnTimer - dt);
    const loss = Math.min(p.mass * f.burnRate * dt, p.mass - cfg.mass.min);
    if (loss > 0) {
      p.mass -= loss;
      p.burnDebt += loss;
      refreshPlayerDerived(world, p);
    }
    // Heavy bodies release bigger embers, not more of them.
    const ember = Math.max(f.emberMass, (p.mass * f.burnRate) / f.maxEmbersPerSecond);
    while (p.burnDebt >= ember) {
      // Tiny embers burn away: their mass goes back to the arena.
      if (ember < f.dustMass) world.arenaMassPool += ember;
      else releaseEmber(world, p, ember);
      p.burnDebt -= ember;
    }
    if (p.burnTimer === 0) {
      p.burnImmune = f.burnImmuneTime;
      if (p.burnDebt > 0) world.arenaMassPool += p.burnDebt;
      p.burnDebt = 0;
    }
  }
}

function releaseEmber(world: World, p: Player, mass: number): void {
  const f = world.config.fire;
  const rng = world.rng;
  const a = rng.angle();
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const r = neutralRadius(mass, world.config);
  const dist = p.radius + r + 1;
  const v = (f.emberSpeed + f.emberRangeSpeed * p.gravityRange) * rng.range(0.6, 1.2);
  world.spawnDroplet(p.x + dx * dist, p.y + dy * dist, p.vx + dx * v, p.vy + dy * v, mass, p.id, f.emberImmune, f.emberColor);
}
