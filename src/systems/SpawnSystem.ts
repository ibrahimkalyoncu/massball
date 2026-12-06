import type { World } from '../core/World';
import { gravityRange } from '../physics/MassModel';

/** Fills the arena with the configured neutral objects and power-ups. */
export function populateArena(world: World): void {
  const cfg = world.config;
  cfg.neutrals.types.forEach((type, typeIndex) => {
    for (let i = world.neutralCounts[typeIndex] ?? 0; i < type.count; i++) {
      spawnNaturalNeutral(world, typeIndex);
    }
  });
  while (world.powerUpCount < cfg.magnet.powerUpCount) spawnPowerUp(world);
  world.flush();
}

/**
 * Keeps the arena supplied:
 *  - natural neutral objects come back at a limited rate per type,
 *  - mass in the arena pool (decay, small boost leftovers) comes back as droplets,
 *  - magnet power-ups come back after a short delay.
 */
export function updateSpawns(world: World, dt: number): void {
  const cfg = world.config;
  const types = cfg.neutrals.types;
  const state = world.spawnState;

  // Each type refills at its own rate, only while it is below its target count.
  for (let t = 0; t < types.length; t++) {
    const type = types[t];
    if ((world.neutralCounts[t] ?? 0) >= type.count) {
      state.typeBudget[t] = 0;
      continue;
    }
    state.typeBudget[t] += type.respawnPerSecond * dt;
    while (state.typeBudget[t] >= 1 && (world.neutralCounts[t] ?? 0) < type.count) {
      if (world.neutralTotal >= cfg.neutrals.maxEntities) {
        state.typeBudget[t] = 0;
        break;
      }
      spawnNaturalNeutral(world, t);
      state.typeBudget[t] -= 1;
    }
  }

  let guard = 0;
  const dropletMass = cfg.decay.dropletMass;
  while (world.arenaMassPool >= dropletMass && guard++ < 200) {
    if (world.neutralTotal >= cfg.neutrals.maxEntities) break;
    const pos = findOpenPosition(world, 120);
    world.spawnDroplet(pos.x, pos.y, 0, 0, dropletMass, -1, 0, cfg.neutrals.dropletColor);
    world.arenaMassPool -= dropletMass;
  }

  if (world.powerUpCount < cfg.magnet.powerUpCount) {
    state.powerUpTimer += dt;
    if (state.powerUpTimer > 3) {
      state.powerUpTimer = 0;
      spawnPowerUp(world);
    }
  }
}

function spawnNaturalNeutral(world: World, typeIndex: number): void {
  const pos = findOpenPosition(world, 60);
  world.spawnNeutral(pos.x, pos.y, typeIndex);
}

function spawnPowerUp(world: World): void {
  const pos = findOpenPosition(world, 250);
  world.spawnPowerUp(pos.x, pos.y);
}

/** A random point that is not inside a player's body (a few tries). */
function findOpenPosition(world: World, clearance: number): { x: number; y: number } {
  const cfg = world.config;
  const rng = world.rng;
  const margin = 40;
  let x = 0;
  let y = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    x = rng.range(margin, cfg.world.width - margin);
    y = rng.range(margin, cfg.world.height - margin);
    let ok = true;
    for (const p of world.players) {
      const dx = p.x - x;
      const dy = p.y - y;
      const r = p.radius + clearance;
      if (dx * dx + dy * dy < r * r) {
        ok = false;
        break;
      }
    }
    if (ok) break;
  }
  return { x, y };
}

/**
 * Spawn point for a new player: the candidate that is farthest outside the
 * gravity range of every player that could absorb it.
 */
export function findPlayerSpawnPoint(world: World, mass: number): { x: number; y: number } {
  const cfg = world.config;
  const rng = world.rng;
  const margin = 250;
  let bestX = cfg.world.width / 2;
  let bestY = cfg.world.height / 2;
  let bestScore = -Infinity;
  for (let i = 0; i < cfg.spawn.candidateCount; i++) {
    const x = rng.range(margin, cfg.world.width - margin);
    const y = rng.range(margin, cfg.world.height - margin);
    let score = Infinity;
    for (const p of world.players) {
      const dx = p.x - x;
      const dy = p.y - y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const danger = p.mass >= mass * cfg.absorption.ratio;
      const reach = danger
        ? gravityRange(p.mass, p.compressionLevel, cfg) + p.radius + cfg.spawn.safeMargin
        : p.radius * 3 + 80;
      score = Math.min(score, d - reach);
    }
    if (score === Infinity) score = 0;
    if (score > bestScore) {
      bestScore = score;
      bestX = x;
      bestY = y;
    }
    if (bestScore > 600) break;
  }
  return { x: bestX, y: bestY };
}
