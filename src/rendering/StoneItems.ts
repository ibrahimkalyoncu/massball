import type { Graphics } from 'pixi.js';

/** Glow of stone items and of the stone-mode effects. */
export const STONE_GLOW = 0xffc94d;

const TAU = Math.PI * 2;
/** Corner radii of the rock (fraction of its radius), so it is not a regular polygon. */
const CORNERS = [1, 0.8, 0.95, 0.76, 1, 0.84, 0.9];

/**
 * A stone item: a dark faceted rock with a glowing crack, a soft golden glow
 * and three arcs that turn around it, so it reads as "pick me up". `r` is the
 * pickup radius; `seed` makes the items move out of step.
 */
export function drawStoneItem(g: Graphics, x: number, y: number, r: number, time: number, seed: number): void {
  const bob = 1 + 0.06 * Math.sin(time * 3 + seed);
  const R = r * 0.62 * bob;
  const pulse = 0.5 + 0.5 * Math.sin(time * 4 + seed * 1.7);

  g.circle(x, y, R * 2.4).fill({ color: STONE_GLOW, alpha: 0.06 + 0.05 * pulse });
  g.circle(x, y, R * 1.65).fill({ color: STONE_GLOW, alpha: 0.1 + 0.07 * pulse });

  // Three arcs that turn around the rock.
  const turn = time * 1.4 + seed;
  for (let k = 0; k < 3; k++) {
    const a0 = turn + (k * TAU) / 3;
    g.moveTo(x + Math.cos(a0) * R * 1.8, y + Math.sin(a0) * R * 1.8)
      .arc(x, y, R * 1.8, a0, a0 + 1.1)
      .stroke({ width: R * 0.13, color: STONE_GLOW, alpha: 0.55 + 0.35 * pulse, cap: 'round' });
  }

  // The rock, turning slowly.
  const spin = time * 0.5 + seed;
  const n = CORNERS.length;
  for (let i = 0; i < n; i++) {
    const a = spin + (i / n) * TAU;
    const d = R * CORNERS[(i + seed) % n];
    if (i === 0) g.moveTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
    else g.lineTo(x + Math.cos(a) * d, y + Math.sin(a) * d);
  }
  g.closePath();
  g.fill({ color: 0x5d6080 }).stroke({ width: R * 0.14, color: 0x2a2b44, join: 'round' });

  // A lit facet on the top left.
  g.moveTo(x - R * 0.62, y - R * 0.1)
    .lineTo(x - R * 0.28, y - R * 0.68)
    .lineTo(x + R * 0.22, y - R * 0.55)
    .lineTo(x - R * 0.05, y - R * 0.08)
    .closePath()
    .fill({ color: 0xa3a7cc, alpha: 0.9 });

  // The glowing crack.
  const c = Math.cos(spin);
  const s = Math.sin(spin);
  const pts = [-0.7, 0.15, -0.25, -0.12, 0.05, 0.2, 0.35, -0.05, 0.72, 0.18];
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < pts.length; i += 2) {
      const px = pts[i] * R;
      const py = pts[i + 1] * R;
      const wx = x + px * c - py * s;
      const wy = y + px * s + py * c;
      if (i === 0) g.moveTo(wx, wy);
      else g.lineTo(wx, wy);
    }
    if (pass === 0) g.stroke({ width: R * 0.2, color: STONE_GLOW, alpha: 0.85, cap: 'round', join: 'round' });
    else g.stroke({ width: R * 0.07, color: 0xffffff, alpha: 0.9, cap: 'round', join: 'round' });
  }

  g.circle(x - R * 0.35, y - R * 0.45, R * 0.1).fill({ color: 0xffffff, alpha: 0.85 });
}
