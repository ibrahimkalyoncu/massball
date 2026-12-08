import { describe, expect, it } from 'vitest';
import { JellyBody, type JellyInput } from '../src/rendering/JellyRenderer';

/** A body at rest. */
const still: JellyInput = { x: 0, y: 0, radius: 40, vx: 0, vy: 0, gx: 0, gy: 0, referenceSpeed: 600, boosting: false, contacts: [], contactCount: 0 };

/** Records the outline points that tracePath adds. */
function outline(body: JellyBody): { x: number; y: number }[] {
  const pts: { x: number; y: number }[] = [];
  const g = {
    moveTo(x: number, y: number) {
      pts.push({ x, y });
      return g;
    },
    lineTo(x: number, y: number) {
      pts.push({ x, y });
      return g;
    },
    closePath() {
      return g;
    },
  };
  body.tracePath(g as never, 0, 0, 1, true);
  return pts;
}

describe('jelly bite mark', () => {
  it('cuts a round piece out of the bitten side, with more outline points there', () => {
    const body = new JellyBody(48, 40, 0);
    body.update(1 / 60, still);
    const before = outline(body).length;
    const right = body.edge(0);
    const left = body.edge(Math.PI);
    body.bite(1, 0, 0.42);
    body.update(1 / 60, still);
    // The side that faces the biter (+x) is cut deep; the other side stays.
    expect(body.edge(0)).toBeLessThan(right - 0.3);
    expect(body.edge(Math.PI)).toBeCloseTo(left, 1);
    // Far to the side of the cut nothing changes.
    expect(body.edge(Math.PI / 2)).toBeGreaterThan(0.85);
    expect(outline(body).length).toBeGreaterThan(before);
  });

  it('has tooth marks: the cut edge goes in and out', () => {
    const body = new JellyBody(48, 40, 0);
    body.bite(1, 0, 0.42);
    body.update(1 / 60, still);
    const samples: number[] = [];
    for (let a = -0.45; a <= 0.45; a += 0.01) samples.push(body.edge(a));
    let turns = 0;
    for (let i = 2; i < samples.length; i++) {
      const d1 = samples[i - 1] - samples[i - 2];
      const d2 = samples[i] - samples[i - 1];
      if (Math.sign(d1) !== Math.sign(d2) && Math.abs(d1) > 1e-4 && Math.abs(d2) > 1e-4) turns++;
    }
    expect(turns).toBeGreaterThanOrEqual(3);
  });

  it('heals: after a little over a second the outline is whole again', () => {
    const body = new JellyBody(48, 40, 0);
    body.bite(1, 0, 0.42);
    for (let i = 0; i < 30; i++) body.update(1 / 60, still);
    const half = body.edge(0);
    for (let i = 0; i < 90; i++) body.update(1 / 60, still);
    expect(body.edge(0)).toBeGreaterThan(half);
    expect(body.edge(0)).toBeGreaterThan(0.8);
  });
});
