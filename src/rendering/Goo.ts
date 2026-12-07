import type { Graphics } from 'pixi.js';

/** Outline of a liquid neck between two round blobs: two curves and the ends on each blob. */
export interface GooNeck {
  /** On blob 1. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** On blob 2. */
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  /** Control points: a→c uses h1 and h3, d→b uses h4 and h2. */
  h1x: number;
  h1y: number;
  h2x: number;
  h2y: number;
  h3x: number;
  h3y: number;
  h4x: number;
  h4y: number;
}

const HANDLE = 2.4;

function clamp1(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/**
 * Computes the liquid neck (metaball style) between blob 1 (x1, y1, r1) and
 * blob 2 (x2, y2, r2). The neck is wide when the blobs touch, gets thinner as
 * they move apart and is gone when the gap is larger than `reach` × r2.
 * `spread` (0..1) sets how much of the blobs the neck holds. Returns false
 * when there is no neck (too far apart, or one blob is inside the other).
 */
export function gooNeck(
  out: GooNeck,
  x1: number,
  y1: number,
  r1: number,
  x2: number,
  y2: number,
  r2: number,
  reach = 1.5,
  spread = 0.5,
): boolean {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const d = Math.sqrt(vx * vx + vy * vy);
  const touch = r1 + r2;
  const maxDist = touch + r2 * reach;
  if (r1 <= 0 || r2 <= 0 || d >= maxDist || d <= Math.abs(r1 - r2)) return false;

  let u1 = 0;
  let u2 = 0;
  if (d < touch) {
    u1 = Math.acos(clamp1((r1 * r1 + d * d - r2 * r2) / (2 * r1 * d)));
    u2 = Math.acos(clamp1((r2 * r2 + d * d - r1 * r1) / (2 * r2 * d)));
  }
  // The neck pinches toward nothing as the gap grows, so it does not snap.
  const v = d > touch ? spread * Math.sqrt(1 - (d - touch) / (maxDist - touch)) : spread;
  const angle = Math.atan2(vy, vx);
  const maxSpread = Math.acos(clamp1((r1 - r2) / d));

  const a1 = angle + u1 + (maxSpread - u1) * v;
  const a2 = angle - u1 - (maxSpread - u1) * v;
  const a3 = angle + Math.PI - u2 - (Math.PI - u2 - maxSpread) * v;
  const a4 = angle - Math.PI + u2 + (Math.PI - u2 - maxSpread) * v;

  out.ax = x1 + Math.cos(a1) * r1;
  out.ay = y1 + Math.sin(a1) * r1;
  out.bx = x1 + Math.cos(a2) * r1;
  out.by = y1 + Math.sin(a2) * r1;
  out.cx = x2 + Math.cos(a3) * r2;
  out.cy = y2 + Math.sin(a3) * r2;
  out.dx = x2 + Math.cos(a4) * r2;
  out.dy = y2 + Math.sin(a4) * r2;

  const ex = out.ax - out.cx;
  const ey = out.ay - out.cy;
  const handle = Math.min(v * HANDLE, Math.sqrt(ex * ex + ey * ey) / touch) * Math.min(1, (d * 2) / touch);
  const k1 = r1 * handle;
  const k2 = r2 * handle;
  const half = Math.PI / 2;
  out.h1x = out.ax + Math.cos(a1 - half) * k1;
  out.h1y = out.ay + Math.sin(a1 - half) * k1;
  out.h2x = out.bx + Math.cos(a2 + half) * k1;
  out.h2y = out.by + Math.sin(a2 + half) * k1;
  out.h3x = out.cx + Math.cos(a3 + half) * k2;
  out.h3y = out.cy + Math.sin(a3 + half) * k2;
  out.h4x = out.dx + Math.cos(a4 - half) * k2;
  out.h4y = out.dy + Math.sin(a4 - half) * k2;
  return true;
}

/** Adds the neck as a closed path (fill it after). */
export function traceGooNeck(g: Graphics, n: GooNeck): void {
  g.moveTo(n.ax, n.ay)
    .bezierCurveTo(n.h1x, n.h1y, n.h3x, n.h3y, n.cx, n.cy)
    .lineTo(n.dx, n.dy)
    .bezierCurveTo(n.h4x, n.h4y, n.h2x, n.h2y, n.bx, n.by)
    .closePath();
}

export function createGooNeck(): GooNeck {
  return { ax: 0, ay: 0, bx: 0, by: 0, cx: 0, cy: 0, dx: 0, dy: 0, h1x: 0, h1y: 0, h2x: 0, h2y: 0, h3x: 0, h3y: 0, h4x: 0, h4y: 0 };
}
