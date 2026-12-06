import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';

/** A quiet arena: no food, no power-ups, no bots, no decay. Tests add what they need. */
export function testConfig(edit?: (cfg: GameConfig) => void): GameConfig {
  const cfg = createConfig();
  cfg.world.width = 8000;
  cfg.world.height = 8000;
  for (const t of cfg.neutrals.types) {
    t.count = 0;
    t.respawnPerSecond = 0;
  }
  cfg.magnet.powerUpCount = 0;
  cfg.bots.count = 0;
  cfg.decay.ratePerSecond = 0;
  edit?.(cfg);
  return cfg;
}

export function testWorld(edit?: (cfg: GameConfig) => void): World {
  return new World(testConfig(edit));
}

/** Adds a neutral object of any mass (as an ownerless droplet). */
export function addNeutral(world: World, x: number, y: number, mass: number) {
  return world.spawnDroplet(x, y, 0, 0, mass, -1, 0, 0x999999);
}

export const CENTER = 4000;
