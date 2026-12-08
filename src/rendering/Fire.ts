import type { Graphics } from 'pixi.js';

/** Colors of the flames, from the outer edge to the hot core. */
export const FLAME_DEEP = 0xc81e14;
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
  { scale: 1.6, tail: 2.7, color: FLAME_DEEP, alpha: 0.35 },
  { scale: 1.42, tail: 2.1, color: FLAME_OUTER, alpha: 0.6 },
  { scale: 1.26, tail: 1.5, color: FLAME_MID, alpha: 0.75 },
  { scale: 1.12, tail: 0.95, color: FLAME_CORE, alpha: 0.85 },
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

/**
 * The heat over a blazing body: an orange wash, a white-hot glow on the front
 * and flame licks on the rim, so the whole slime reads as a fireball. The face
 * stays visible. Draw it after the body. (dx, dy): direction of motion.
 */
export function drawBlazeOver(g: Graphics, x: number, y: number, R: number, dx: number, dy: number, time: number, k: number): void {
  const pulse = 0.5 + 0.5 * Math.sin(time * 23);
  g.circle(x, y, R * 1.02).fill({ color: FLAME_MID, alpha: (0.22 + 0.06 * pulse) * k });
  g.circle(x + dx * R * 0.45, y + dy * R * 0.45, R * 0.55).fill({ color: FLAME_CORE, alpha: 0.22 * k });
  g.circle(x + dx * R * 0.6, y + dy * R * 0.6, R * 0.28).fill({ color: 0xffffff, alpha: 0.18 * k });
  // Licks: short tongues over the rim, mostly at the sides and behind.
  const heading = Math.atan2(dy, dx);
  for (let i = 0; i < 9; i++) {
    const a = heading + Math.PI * (0.35 + (1.3 * i) / 8);
    const beat = Math.max(0, Math.sin(time * 14 + i * 2.3));
    const len = R * (0.18 + 0.32 * beat) * k;
    const bx = x + Math.cos(a) * R * 0.9;
    const by = y + Math.sin(a) * R * 0.9;
    const w = R * 0.16;
    const nx = -Math.sin(a);
    const ny = Math.cos(a);
    g.moveTo(bx + nx * w, by + ny * w)
      .lineTo(bx + Math.cos(a) * len, by + Math.sin(a) * len)
      .lineTo(bx - nx * w, by - ny * w)
      .closePath()
      .fill({ color: i % 2 === 0 ? FLAME_CORE : FLAME_MID, alpha: 0.7 * k });
  }
}
