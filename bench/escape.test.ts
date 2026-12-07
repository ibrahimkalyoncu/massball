import { test } from 'vitest';
import type { GameConfig } from '../src/core/GameConfig';
import { gravityRange } from '../src/physics/MassModel';
import { CENTER, testWorld } from '../tests/helpers';

/**
 * Escape bench: a prey holds boost straight away from a predator that chases
 * it (with a lead, and in the "+B" columns with boost when it is close, as a
 * bot does). It starts close (a small gap) or at 40% of the predator's range.
 * Each cell: esc (out of the range) / dead / in (alive, still in the range
 * after 8 s), the time, and when the prey caught fire.
 *
 * Run: npm run escape
 */

type Outcome = 'esc' | 'dead' | 'in';

function chase(prey: number, predator: number, startShare: number, predatorBoost: boolean, edit: (c: GameConfig) => void): string {
  const world = testWorld(edit);
  const big = world.createPlayer('big', true, predator, CENTER, CENTER);
  const range = gravityRange(predator, big.compressionLevel, world.config);
  const contact = big.radius + 30;
  const small = world.createPlayer('small', true, prey, CENTER + contact + 40 + (range - contact) * startShare, CENTER);
  small.spawnProtection = 0;
  big.spawnProtection = 0;
  const rate = world.config.simulation.tickRate;
  let fire = -1;
  let outcome: Outcome = 'in';
  let i = 0;
  for (; i < 8 * rate; i++) {
    if (!small.alive) {
      outcome = 'dead';
      break;
    }
    const dx = small.x - big.x;
    const dy = small.y - big.y;
    const d = Math.hypot(dx, dy);
    if (d > range + small.radius + 100) {
      outcome = 'esc';
      break;
    }
    small.command.moveX = dx / d;
    small.command.moveY = dy / d;
    small.command.boost = true;
    const tx = small.x + small.vx * 0.35 - big.x;
    const ty = small.y + small.vy * 0.35 - big.y;
    const tl = Math.hypot(tx, ty) || 1;
    big.command.moveX = tx / tl;
    big.command.moveY = ty / tl;
    big.command.boost = predatorBoost && d < 420 + big.radius;
    world.step();
    if (fire < 0 && small.blazing) fire = (i + 1) / rate;
  }
  return `${outcome} ${(i / rate).toFixed(1)}s${fire >= 0 ? ` fire@${fire.toFixed(1)}` : ''}`;
}

function table(label: string, edit: (c: GameConfig) => void): string {
  const pairs: [number, number][] = [[130, 400], [200, 1600], [400, 1600], [400, 6400], [1000, 25600], [3000, 50000]];
  const rows = [label, 'prey vs predator: close | close+B | mid | mid+B'];
  for (const [a, b] of pairs) {
    const cells = [chase(a, b, 0, false, edit), chase(a, b, 0, true, edit), chase(a, b, 0.4, false, edit), chase(a, b, 0.4, true, edit)];
    rows.push(`${a} vs ${b}: ${cells.join(' | ')}`);
  }
  return rows.join('\n');
}

test('escape table', () => {
  console.log(table('current', () => {}));
  console.log(
    table('boost-held (no boost help, no heat when trapped)', (c) => {
      c.gravity.boostGravityScale = 1;
      c.fire.wellHeatTime = Infinity;
    }),
  );
});
