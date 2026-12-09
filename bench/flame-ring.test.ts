import { it } from 'vitest';
import type { GameConfig } from '../src/core/GameConfig';
import { testWorld, CENTER } from '../tests/helpers';

/**
 * Flame ring bench: how many stick motions close a flame ring, for each rule
 * variant and player mass. The player is set on fire, then steers for up to
 * 5 s; a motion counts when a ring closes before the flame goes out.
 *
 * Run: npx vitest run --config bench/vitest.config.ts bench/flame-ring.test.ts --silent=false
 */

const VARIANTS: { label: string; edit: (c: GameConfig) => void }[] = [
  { label: 'current', edit: () => {} },
  { label: '2 s, crossing only', edit: (c) => ((c.fire.ring.trailTime = 2), (c.fire.ring.closeReach = -1000)) },
  { label: '3 s, crossing only', edit: (c) => ((c.fire.ring.trailTime = 3), (c.fire.ring.closeReach = -1000)) },
  { label: '3 s trail (before)', edit: (c) => (c.fire.ring.trailTime = 3) },
  { label: 'near miss 60', edit: (c) => (c.fire.ring.closeReach = 60) },
];

type Steer = (p: { vx: number; vy: number }, dt: number, rnd: () => number) => number;

/** Each style makes a fresh steering function (it may keep state). */
const STYLES: { label: string; make: () => Steer }[] = [];
// A thumb that draws a circle on the stick in `period` s.
for (const period of [1, 1.3, 1.6, 2, 2.5, 3, 3.5]) {
  STYLES.push({
    label: `circle ${period} s`,
    make: () => {
      let phase = 0;
      return (_p, dt) => (phase += (dt / period) * Math.PI * 2);
    },
  });
}
// A fixed angle ahead of the motion.
for (const deg of [45, 60, 75, 90]) STYLES.push({ label: `offset ${deg}`, make: () => (p) => Math.atan2(p.vy, p.vx) + (deg * Math.PI) / 180 });
// A shaky thumb: the turn rate drifts and the direction jitters.
for (const period of [1.3, 1.8, 2.5]) {
  for (const seed of [1, 2, 3]) {
    STYLES.push({
      label: `shaky ${period} s #${seed}`,
      make: () => {
        let phase = 0;
        let rate = 1;
        return (_p, dt, rnd) => {
          rate = Math.max(0.6, Math.min(1.4, rate + (rnd() - 0.5) * 0.15));
          phase += (dt / period) * Math.PI * 2 * rate;
          return phase + (rnd() - 0.5) * 0.9;
        };
      },
    });
  }
}

it('flame ring: closed loops per steering style', () => {
  const out: string[] = [];
  for (const boost of [false, true]) {
    for (const v of VARIANTS) {
      const parts: string[] = [];
      let failedAt1000: string[] = [];
      for (const mass of [300, 1000, 3000]) {
        let ok = 0;
        let timeSum = 0;
        const failed: string[] = [];
        STYLES.forEach((style, i) => {
          const t = fly(mass, style.make(), v.edit, i * 7919 + mass, boost);
          if (t >= 0) {
            ok++;
            timeSum += t;
          } else failed.push(style.label);
        });
        if (mass === 1000) failedAt1000 = failed;
        parts.push(`mass ${mass}: ${ok}/${STYLES.length} (avg ${(timeSum / Math.max(1, ok)).toFixed(1)} s)`);
      }
      out.push(`${boost ? 'boost held' : 'no boost'}, ${v.label}: ${parts.join(' | ')}`, `  no ring at mass 1000: ${failedAt1000.join(', ') || '-'}`);
    }
  }
  console.log(out.join(String.fromCharCode(10)));
});

/** Seconds until a ring closes, or -1. Players above 400 mass are kept on fire (they catch fire in a trap). */
function fly(mass: number, steer: Steer, edit: (c: GameConfig) => void, seed: number, boost: boolean): number {
  const world = testWorld(edit);
  let s = seed;
  const rnd = (): number => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
  const p = world.createPlayer('p', true, mass, CENTER, CENTER);
  p.command.boost = true;
  p.command.moveX = 1;
  for (let i = 0; i < 30; i++) {
    world.step();
    p.heat = 1;
    p.blazing = true;
  }
  p.command.boost = boost;
  world.drainEvents();
  for (let i = 0; i < 5 / world.dt; i++) {
    const a = steer(p, world.dt, rnd);
    p.command.moveX = Math.cos(a);
    p.command.moveY = Math.sin(a);
    world.step();
    if (mass > 400) {
      p.heat = 1;
      p.blazing = true;
    }
    if (world.drainEvents().some((e) => e.type === 'flameRing')) return (i + 1) * world.dt;
    if (!p.blazing) return -1;
  }
  return -1;
}
