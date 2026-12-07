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
 * seldom (for example when a giant's gravity pulls them). While it blazes:
 *  - nobody can absorb it (Player.absorbProtected),
 *  - a touch sets a player that it cannot absorb on fire. That player burns
 *    for `burnTime` s and loses `burnRate` of its mass per second as embers
 *    that fly out of its gravity well. Anyone can eat the embers at once; the
 *    burning player can take them back only after `emberImmune` s.
 * When the player slows down, the flame burns down and goes out after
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
    const over = Math.sqrt(p.vx * p.vx + p.vy * p.vy) - f.igniteSpeed;
    if (over >= 0) p.heat = Math.min(1, p.heat + (Math.min(1, over / f.heatSpread) * dt) / f.heatUpTime);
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
 * A blazing player sets the players it touches on fire, if it cannot absorb
 * them (lighter ones are food: absorption takes them).
 */
export function applyFireContacts(world: World): void {
  if (!world.config.fire.enabled) return;
  const cfg = world.config;
  const ratio = cfg.absorption.ratio;
  const players = world.players;
  for (let i = 0; i < players.length; i++) {
    const s = players[i];
    if (!s.blazing || !s.alive) continue;
    for (let j = 0; j < players.length; j++) {
      const t = players[j];
      if (t === s || !t.alive || t.blazing || t.burnTimer > 0 || t.burnImmune > 0 || t.spawnProtection > 0) continue;
      if (s.mass >= t.mass * ratio) continue;
      const dx = t.x - s.x;
      const dy = t.y - s.y;
      const reach = s.radius + t.radius + 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= reach * reach) continue;
      ignite(world, s, t, dx, dy, Math.sqrt(d2));
    }
  }
}

/** Sets player `t` on fire; `s` touched it (dx, dy from s to t, distance d). */
export function ignite(world: World, s: Player, t: Player, dx: number, dy: number, d: number): void {
  t.burnTimer = world.config.fire.burnTime;
  const k = d > 1e-6 ? s.radius / d : 0;
  world.events.push({ type: 'burn', playerId: s.id, targetId: t.id, x: s.x + dx * k, y: s.y + dy * k });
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
      releaseEmber(world, p, ember);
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
