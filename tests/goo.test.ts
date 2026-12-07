import { describe, expect, it } from 'vitest';
import { createGooNeck, gooNeck } from '../src/rendering/Goo';

function width(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1);
}

describe('liquid neck between two blobs', () => {
  it('puts the ends of the neck on both blobs', () => {
    const n = createGooNeck();
    expect(gooNeck(n, 0, 0, 40, 50, 0, 10)).toBe(true);
    expect(Math.hypot(n.ax, n.ay)).toBeCloseTo(40, 6);
    expect(Math.hypot(n.bx, n.by)).toBeCloseTo(40, 6);
    expect(Math.hypot(n.cx - 50, n.cy)).toBeCloseTo(10, 6);
    expect(Math.hypot(n.dx - 50, n.dy)).toBeCloseTo(10, 6);
    // The ends face each other.
    expect(n.ax).toBeGreaterThan(0);
    expect(n.cx).toBeLessThan(50);
  });

  it('gets thinner as the blobs move apart and is gone past its reach', () => {
    const n = createGooNeck();
    const widths: number[] = [];
    for (const d of [52, 56, 60, 64]) {
      expect(gooNeck(n, 0, 0, 40, d, 0, 10, 2.5)).toBe(true);
      widths.push(width(n.ax, n.ay, n.bx, n.by));
    }
    for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThan(widths[i - 1]);
    // Reach 2.5 × 10 past touching (50): gone at 75.
    expect(gooNeck(n, 0, 0, 40, 74, 0, 10, 2.5)).toBe(true);
    expect(gooNeck(n, 0, 0, 40, 75, 0, 10, 2.5)).toBe(false);
  });

  it('has no neck when one blob is inside the other', () => {
    const n = createGooNeck();
    expect(gooNeck(n, 0, 0, 40, 20, 0, 10)).toBe(false);
    expect(gooNeck(n, 0, 0, 0, 20, 0, 10)).toBe(false);
  });
});
