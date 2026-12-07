import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { playerRadius, thresholdForLevel } from '../physics/MassModel';

/**
 * Automatic mass compression, like a stellar collapse. When the mass reaches
 * the next threshold (x4 each level) the player compresses: the mass stays the
 * same, the radius drops, the density and the outgoing gravity rise.
 * There is no maximum level.
 *
 * The level is sticky: it drops again only when the mass falls clearly below
 * the threshold (hysteresis), so a player at a threshold does not flicker.
 */
export function updateCompression(world: World): void {
  const cfg = world.config;
  for (const p of world.players) {
    if (!p.alive) continue;
    // Levels off: the player only grows (MassModel.playerRadius).
    if (!cfg.compression.enabled) {
      refreshPlayerDerived(world, p);
      continue;
    }
    let level = p.compressionLevel;
    while (p.mass >= thresholdForLevel(level + 1, cfg)) {
      level++;
      p.compressionLevel = level;
      p.radius = playerRadius(p.mass, level, cfg);
      world.events.push({ type: 'compress', playerId: p.id, level, x: p.x, y: p.y, radius: p.radius });
    }
    // A shattered player keeps its level until its pieces are back.
    while (level > 0 && p.regroupTimer <= 0 && p.mass < thresholdForLevel(level, cfg) * cfg.compression.decompressHysteresis) {
      level--;
      p.compressionLevel = level;
      world.events.push({ type: 'decompress', playerId: p.id, level });
    }
    refreshPlayerDerived(world, p);
  }
}

export function refreshPlayerDerived(world: World, p: Player): void {
  p.radius = playerRadius(p.mass, p.compressionLevel, world.config);
  if (p.mass > p.stats.maxMass) p.stats.maxMass = p.mass;
  if (p.compressionLevel > p.stats.maxLevel) p.stats.maxLevel = p.compressionLevel;
}
