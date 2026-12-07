import type { Graphics } from 'pixi.js';

/** Colors of the flames, from the outer edge to the hot core. */
export const FLAME_OUTER = 0xff4a1c;
export const FLAME_MID = 0xff9a1f;
export const FLAME_CORE = 0xffe36b;

const TAU = Math.PI * 2;
const POINTS = 30;

interface FlameLayer {
  /** Radius of the layer around the body, as a fraction of the body radius. */
  scale: number;
  /** Length of the tail behind the body, as a fraction of the body radius. */
  tail: number;
  color: number;
  alpha: number;
}

const BLAZE: readonly FlameLayer[] = [
  { scale: 1.34, tail: 1.9, color: FLAME_OUTER, alpha: 0.5 },
  { scale: 1.2, tail: 1.35, color: FLAME_MID, alpha: 0.65 },
  { scale: 1.08, tail: 0.85, color: FLAME_CORE, alpha: 0.7 },
];

const BURN: readonly FlameLayer[] = [
  { scale: 1.22, tail: 0.5, color: FLAME_OUTER, alpha: 0.55 },
  { scale: 1.1, tail: 0.3, color: FLAME_MID, alpha: 0.6 },
];

/**
 * A blazing body: a comet of flame layers with a flickering edge and a tail
 * behind it. (dx, dy) is the unit direction of motion. Draw it before the
 * body, so the body sits in the flame. `k` (0..1) fades it in and out.
 */
export function drawBlaze(g: Graphics, x: number, y: number, R: number, dx: number, dy: number, time: number, k: number): void {
  const heading = Math.atan2(dy, dx);
  for (let l = 0; l < BLAZE.length; l++) {
    const layer = BLAZE[l];
    for (let i = 0; i <= POINTS; i++) {
      const a = (i / POINTS) * TAU;
      // 1 straight behind, 0 at the sides and in front.
      const behind = Math.max(0, -Math.cos(a - heading));
      const tongue = 0.72 + 0.28 * Math.sin(time * 19 + i * 1.7 + l * 2.1);
      const flicker = 0.05 * Math.sin(time * 27 + i * 2.9 + l);
      const r = R * (layer.scale + flicker + layer.tail * behind * behind * tongue * k);
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath().fill({ color: layer.color, alpha: layer.alpha * k });
  }
}

/**
 * A burning body: short flame tongues all around the rim that flicker.
 * Draw it before the body. `k` (0..1) fades it in and out.
 */
export function drawBurn(g: Graphics, x: number, y: number, R: number, time: number, seed: number, k: number): void {
  for (let l = 0; l < BURN.length; l++) {
    const layer = BURN[l];
    for (let i = 0; i <= POINTS; i++) {
      const a = (i / POINTS) * TAU;
      // Tongues: every third point reaches out, each at its own beat.
      const beat = Math.max(0, Math.sin(time * 9 + i * 2.4 + seed + l * 1.3));
      const tongue = i % 3 === 0 ? beat * beat : beat * 0.25;
      const r = R * (layer.scale * (0.92 + 0.08 * k) + layer.tail * tongue * k);
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath().fill({ color: layer.color, alpha: layer.alpha * k });
  }
}
