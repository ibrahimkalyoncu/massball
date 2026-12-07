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
  predatorPullLimit,
  rangeFalloff,
  thrustForTerminalSpeed,
} from '../src/physics/MassModel';
import { shatterFraction } from '../src/systems/ShatterSystem';

/**
 * Prints the numbers that decide how the game feels:
 *  - for a predator and a prey, the pull at points between contact and the
 *    edge of the range, compared with the prey's thrust and boost thrust,
 *  - how fast a boosting prey gets away, next to the predator's own speed,
 *  - how much a player breaks when it absorbs another one.
 * Run: npm run tune
 */
test('gravity and shatter tuning table', () => {
  const cfg = createConfig();
  const dt = 1 / cfg.simulation.tickRate;
  const g = cfg.gravity;

  const thrustOf = (m: number): { thrust: number; boost: number } => ({
    thrust: thrustForTerminalSpeed(playerMaxSpeed(m, cfg), playerDrag(m, cfg), dt),
    boost: thrustForTerminalSpeed(playerMaxSpeed(m, cfg) * cfg.boost.speedMultiplier, playerDrag(m, cfg) * cfg.boost.dragMultiplier, dt),
  });

  /** Pull (acceleration) of predator `src` on prey `tgt` at distance d. */
  const pull = (src: number, tgt: number, d: number): number => {
    const ls = getCompressionLevel(src, cfg);
    const rs = playerRadius(src, ls, cfg);
    const rt = playerRadius(tgt, getCompressionLevel(tgt, cfg), cfg);
    const soft = Math.sqrt(g.softening * g.softening + (rs * g.softeningRadiusFactor) ** 2);
    const range = gravityRange(src, ls, cfg);
    let a = (gravityForce(src, tgt, d, soft, cfg) * gravityMultiplier(ls, cfg) * rangeFalloff(d, range, g.edgeFadeFraction)) / tgt;
    const { boost } = thrustOf(tgt);
    a = Math.min(a, predatorPullLimit(d, rs + rt, range, boost, cfg));
    return Math.min(a, g.maxPlayerAccel, g.boostEscapeFraction * boost);
  };

  const rows: string[] = [];
  rows.push('PREDATOR PULL on the prey, as % of its normal thrust (>100% = boost needed), from contact to the range edge');
  rows.push('src mass | tgt mass | range | contact | 0% | 25% | 50% | 75% | free escape from');
  const pairs: [number, number][] = [
    [200, 100],
    [1600, 100],
    [1600, 400],
    [6400, 400],
    [25600, 1600],
    [102400, 6400],
    [1638400, 25600],
  ];
  for (const [src, tgt] of pairs) {
    const ls = getCompressionLevel(src, cfg);
    const range = gravityRange(src, ls, cfg);
    const contact = playerRadius(src, ls, cfg) + playerRadius(tgt, getCompressionLevel(tgt, cfg), cfg);
    const { thrust } = thrustOf(tgt);
    const at = (f: number): string => `${Math.round((pull(src, tgt, contact + (range - contact) * f) / thrust) * 100)}%`;
    let free = range;
    for (let d = contact; d <= range; d += 2) {
      if (pull(src, tgt, d) < thrust) {
        free = d;
        break;
      }
    }
    rows.push(`${src} | ${tgt} | ${range.toFixed(0)} | ${contact.toFixed(0)} | ${at(0)} | ${at(0.25)} | ${at(0.5)} | ${at(0.75)} | ${free.toFixed(0)} (${Math.round(((free - contact) / (range - contact)) * 100)}%)`);
  }

  rows.push('');
  rows.push('BOOST ESCAPE: terminal speed (u/s) of a boosting prey straight away from the predator, from contact to the range edge');
  rows.push('src mass | tgt mass | 0% | 25% | 50% | 75% | predator speed | predator boost');
  for (const [src, tgt] of pairs) {
    const ls = getCompressionLevel(src, cfg);
    const range = gravityRange(src, ls, cfg);
    const contact = playerRadius(src, ls, cfg) + playerRadius(tgt, getCompressionLevel(tgt, cfg), cfg);
    const { boost } = thrustOf(tgt);
    const boostSpeed = playerMaxSpeed(tgt, cfg) * cfg.boost.speedMultiplier;
    // The terminal speed is linear in the net acceleration (MassModel.thrustForTerminalSpeed).
    const at = (f: number): string => {
      const net = boost - pull(src, tgt, contact + (range - contact) * f) * g.boostGravityScale;
      return `${Math.round((boostSpeed * net) / boost)}`;
    };
    const own = playerMaxSpeed(src, cfg);
    rows.push(`${src} | ${tgt} | ${at(0)} | ${at(0.25)} | ${at(0.5)} | ${at(0.75)} | ${Math.round(own)} | ${Math.round(own * cfg.boost.speedMultiplier)}`);
  }

  rows.push('');
  rows.push('SHATTER: broken share when the absorber eats the prey at a closing speed');
  rows.push('absorber | prey | 335 u/s | 670 u/s | 1070 u/s | 1600 u/s');
  const meals: [number, number][] = [
    [130, 100],
    [200, 100],
    [1000, 100],
    [1000, 700],
    [10000, 100],
    [10000, 2000],
    [100000, 1000],
  ];
  for (const [a, b] of meals) {
    const at = (v: number): string => {
      const f = shatterFraction(a, b, v, cfg);
      const broken = f * (a + b);
      return broken < cfg.shatter.minBrokenMass ? '-' : `${Math.round(f * 100)}% (${Math.round(broken)})`;
    };
    rows.push(`${a} | ${b} | ${at(335)} | ${at(670)} | ${at(1070)} | ${at(1600)}`);
  }

  rows.push('');
  rows.push('radius by mass: ' + [100, 399, 400, 1599, 1600, 6400, 25600, 102400, 409600, 1638400]
    .map((m) => `${m}:${playerRadius(m, getCompressionLevel(m, cfg), cfg).toFixed(0)}`)
    .join('  '));
  rows.push('neutral radius: ' + cfg.neutrals.types.map((t) => `${t.mass}:${neutralRadius(t.mass, cfg).toFixed(1)}`).join('  '));
  console.log(rows.join('\n'));
});
