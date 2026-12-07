import type { GameConfig } from './GameConfig';

/**
 * Optional URL parameters for testing and benchmarking on a device, e.g.
 *   ?debug                      performance overlay
 *   ?bots=99&world=10000&neutrals=3   stress test (3x the neutral objects)
 *   ?seed=42                    another arena layout
 *   ?dpr=2                      render resolution limit
 *   ?tutorial                   start with the tutorial, also after it was seen
 *   ?levels=0                   no compression levels: the player grows as it eats
 *   ?server=http://localhost:8787   another multiplayer server (local test); ?server=off: none
 */
export interface GameOptions {
  server?: string;
  debug: boolean;
  bots?: number;
  worldSize?: number;
  neutralScale?: number;
  seed?: number;
  dpr?: number;
  tutorial?: boolean;
  levels?: boolean;
}

export function readUrlOptions(search: string): GameOptions {
  const params = new URLSearchParams(search);
  const num = (key: string, min: number, max: number): number | undefined => {
    const raw = params.get(key);
    if (raw === null || raw === '') return undefined;
    const v = Number(raw);
    return Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : undefined;
  };
  return {
    server: params.get('server') ?? undefined,
    debug: params.has('debug'),
    bots: num('bots', 0, 200),
    worldSize: num('world', 1500, 20000),
    neutralScale: num('neutrals', 0, 10),
    seed: num('seed', 0, 2 ** 31),
    dpr: num('dpr', 0.5, 4),
    tutorial: params.has('tutorial'),
    levels: params.has('levels') ? params.get('levels') !== '0' : undefined,
  };
}

export function applyOptions(cfg: GameConfig, opts: GameOptions): void {
  if (opts.bots !== undefined) cfg.bots.count = Math.round(opts.bots);
  if (opts.worldSize !== undefined) {
    cfg.world.width = opts.worldSize;
    cfg.world.height = opts.worldSize;
  }
  if (opts.neutralScale !== undefined) {
    for (const t of cfg.neutrals.types) {
      t.count = Math.round(t.count * opts.neutralScale);
      t.respawnPerSecond *= opts.neutralScale;
    }
    cfg.neutrals.maxEntities = Math.max(cfg.neutrals.maxEntities, Math.round(cfg.neutrals.maxEntities * opts.neutralScale));
  }
  if (opts.seed !== undefined) cfg.world.seed = Math.round(opts.seed);
  if (opts.levels !== undefined) cfg.compression.enabled = opts.levels;
}
