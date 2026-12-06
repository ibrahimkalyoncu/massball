import { test } from 'vitest';
import { createConfig } from '../src/core/GameConfig';
import {
  gravityForce,
  gravityMultiplier,
  gravityRange,
  getCompressionLevel,
  playerDrag,
  playerMaxSpeed,
  playerRadius,
  neutralRadius,
  rangeFalloff,
  thrustForTerminalSpeed,
} from '../src/physics/MassModel';

/**
 * Prints the numbers that decide how the game feels: for a predator of a
 * given mass, how far away a prey of a given mass is trapped (gravity
 * stronger than its thrust) with and without boost.
 * Run: npm run tune
 */
test('gravity tuning table', () => {
  const cfg = createConfig();
  const dt = 1 / cfg.simulation.tickRate;
  const g = cfg.gravity;

  const pull = (src: number, tgt: number, d: number): number => {
    const level = getCompressionLevel(src, cfg);
    const r = playerRadius(src, level, cfg) * g.softeningRadiusFactor;
    const soft = Math.sqrt(g.softening * g.softening + r * r);
    const range = gravityRange(src, level, cfg);
    let a =
      (gravityForce(src, tgt, d, soft, cfg) * gravityMultiplier(level, false, cfg) * rangeFalloff(d, range, g.edgeFadeFraction)) /
      tgt;
    const canAbsorb = src >= tgt * cfg.absorption.ratio;
    const thrust = thrustForTerminalSpeed(playerMaxSpeed(tgt, cfg), playerDrag(tgt, cfg), dt);
    if (!canAbsorb) a = Math.min(a, g.nonPredatorPullFactor * thrust);
    const boost = thrustForTerminalSpeed(
      playerMaxSpeed(tgt, cfg) * cfg.boost.speedMultiplier,
      playerDrag(tgt, cfg) * cfg.boost.dragMultiplier,
      dt,
    );
    return Math.min(a, g.maxPlayerAccel, g.boostEscapeFraction * boost);
  };

  const rows: string[] = [];
  rows.push('src mass | tgt mass | range | radius | trap r (no boost) | trap r (boost) | pull@contact');
  const pairs: [number, number][] = [
    [100, 100],
    [200, 100],
    [400, 100],
    [1600, 100],
    [1600, 400],
    [6400, 400],
    [25600, 1600],
    [102400, 6400],
    [1638400, 25600],
  ];
  for (const [src, tgt] of pairs) {
    const level = getCompressionLevel(src, cfg);
    const range = gravityRange(src, level, cfg);
    const thrust = thrustForTerminalSpeed(playerMaxSpeed(tgt, cfg), playerDrag(tgt, cfg), dt);
    const boostThrust = thrustForTerminalSpeed(
      playerMaxSpeed(tgt, cfg) * cfg.boost.speedMultiplier,
      playerDrag(tgt, cfg) * cfg.boost.dragMultiplier,
      dt,
    );
    let trap = 0;
    let trapBoost = 0;
    for (let d = range; d > 0; d -= 2) {
      const a = pull(src, tgt, d);
      if (!trap && a > thrust) trap = d;
      if (!trapBoost && a > boostThrust) trapBoost = d;
    }
    const rs = playerRadius(src, level, cfg);
    const rt = playerRadius(tgt, getCompressionLevel(tgt, cfg), cfg);
    rows.push(
      `${src} | ${tgt} | ${range.toFixed(0)} | ${rs.toFixed(1)} | ${trap} (thrust ${thrust.toFixed(0)}) | ${trapBoost.toFixed(0)} (boost ${boostThrust.toFixed(0)}) | ${pull(src, tgt, rs + rt).toFixed(0)}`,
    );
  }

  rows.push('');
  rows.push('pellet pull from a player (mass -> accel at 60 / 120 / 200 units)');
  for (const src of [100, 400, 1600, 25600]) {
    const level = getCompressionLevel(src, cfg);
    const r = playerRadius(src, level, cfg);
    const soft = Math.sqrt(g.softening ** 2 + r * r);
    const range = gravityRange(src, level, cfg);
    const at = (d: number): string =>
      Math.min(
        g.maxNeutralAccel,
        gravityForce(src, 1, d, soft, cfg) * gravityMultiplier(level, false, cfg) * rangeFalloff(d, range, g.edgeFadeFraction),
      ).toFixed(0);
    rows.push(`${src}: ${at(60)} / ${at(120)} / ${at(200)}`);
  }

  rows.push('');
  rows.push('radius by mass: ' + [100, 399, 400, 1599, 1600, 6400, 25600, 102400, 409600, 1638400]
    .map((m) => `${m}:${playerRadius(m, getCompressionLevel(m, cfg), cfg).toFixed(0)}`)
    .join('  '));
  rows.push('neutral radius: ' + cfg.neutrals.types.map((t) => `${t.mass}:${neutralRadius(t.mass, cfg).toFixed(1)}`).join('  '));
  console.log(rows.join('\n'));
});
