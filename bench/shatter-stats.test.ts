import { test } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { createConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import { populateArena } from '../src/systems/SpawnSystem';

/**
 * Gameplay statistics of the shatter rule in the default arena with bots:
 * how often players shatter, how much breaks off and how much is lost.
 * Run: npx vitest run --config bench/vitest.config.ts bench/shatter-stats.test.ts --silent=false
 */
test('shatter statistics, default arena', () => {
  const cfg = createConfig();
  const world = new World(cfg);
  populateArena(world);
  const bots = new BotManager(world);
  bots.spawnBots(cfg.bots.count);
  const seconds = 180;
  let kills = 0;
  let shatters = 0;
  let fractionSum = 0;
  let brokenSum = 0;
  let lostSum = 0;
  let regroups = 0;
  let speedSum = 0;
  const lines: string[] = [];
  for (let i = 0; i < seconds * cfg.simulation.tickRate; i++) {
    bots.update(world.dt);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'playerKilled') kills++;
      if (e.type === 'shatter') {
        shatters++;
        fractionSum += e.fraction;
        brokenSum += e.brokenMass;
        speedSum += e.impactSpeed;
      }
      if (e.type === 'regroup') {
        regroups++;
        lostSum += e.lost;
      }
    }
    if ((i + 1) % (30 * cfg.simulation.tickRate) === 0) {
      const top = [...world.players].sort((a, b) => b.mass - a.mass).slice(0, 3);
      lines.push(`t=${(i + 1) / cfg.simulation.tickRate}s top: ${top.map((p) => `${p.name} ${Math.round(p.mass)}`).join(', ')}`);
    }
  }
  console.log(
    [
      `kills=${kills} shatters=${shatters} (${Math.round((shatters / Math.max(1, kills)) * 100)}% of kills)`,
      `avg broken share=${Math.round((fractionSum / Math.max(1, shatters)) * 100)}% avg broken mass=${Math.round(brokenSum / Math.max(1, shatters))} avg impact speed=${Math.round(speedSum / Math.max(1, shatters))}`,
      `regroups=${regroups} avg lost per shatter=${Math.round(lostSum / Math.max(1, regroups))} (${Math.round((lostSum / Math.max(1, brokenSum)) * 100)}% of the broken mass)`,
      ...lines,
    ].join('\n'),
  );
});
