import type { Graphics } from 'pixi.js';
import { darken, lerpColor, lighten } from './Colors';
import { JellyBody } from './JellyRenderer';

/** Number of body patterns (bubbles, spots, belly, blush and freckles). */
export const PATTERN_COUNT = 4;

const PUPIL = 0x1a1030;
const TAU = Math.PI * 2;

/**
 * Presentation state of one player: the jelly outline and the face. It reads
 * the simulation and never changes it.
 */
export class SlimeVisual {
  readonly jelly: JellyBody;
  color: number;
  readonly pattern: number;
  readonly phase: number;
  /** Smoothed movement direction, length 0..1. The face turns toward it. */
  lookX = 0;
  lookY = 0;
  /** Where the pupils point (length about 0..1). */
  eyeX = 0;
  eyeY = 0;
  /** 0..1: a player that can absorb this one is close. */
  fear = 0;
  /** Seconds of the happy (eating) face that are left. */
  eat = 0;
  /** 0..1: shattered and dizzy. */
  dizzy = 0;
  private blinkWait: number;
  private blinkLeft = 0;

  constructor(points: number, radius: number, id: number, color: number) {
    this.phase = (id * 2.399) % TAU;
    this.jelly = new JellyBody(points, radius, this.phase);
    this.color = color;
    this.pattern = (id * 5 + 3) % PATTERN_COUNT;
    this.blinkWait = 1 + Math.random() * 3;
  }

  get blinking(): boolean {
    return this.blinkLeft > 0;
  }

  /**
   * Updates the face. `fearTarget` is 0..1; (threatX, threatY) is the unit
   * direction to the threat. `regrouping` is true while the pieces are out.
   */
  updateFace(
    dt: number,
    vx: number,
    vy: number,
    referenceSpeed: number,
    fearTarget: number,
    threatX: number,
    threatY: number,
    regrouping: boolean,
    time: number,
  ): void {
    const speed = Math.sqrt(vx * vx + vy * vy);
    const k = Math.min(1, speed / Math.max(1, referenceSpeed * 0.8));
    const tx = speed > 1 ? (vx / speed) * k : 0;
    const ty = speed > 1 ? (vy / speed) * k : 0;
    const f = 1 - Math.exp(-8 * dt);
    this.lookX += (tx - this.lookX) * f;
    this.lookY += (ty - this.lookY) * f;

    const rate = fearTarget > this.fear ? 10 : 2.5;
    this.fear += (fearTarget - this.fear) * (1 - Math.exp(-rate * dt));
    this.dizzy += ((regrouping ? 1 : 0) - this.dizzy) * (1 - Math.exp(-10 * dt));
    if (this.eat > 0) this.eat = Math.max(0, this.eat - dt);

    // Pupils: at the threat when afraid, else where the body goes. A slow
    // look-around when the body stands still.
    let ex = this.lookX;
    let ey = this.lookY;
    if (this.fear > 0.3) {
      ex = threatX;
      ey = threatY;
    } else if (ex * ex + ey * ey < 0.03) {
      ex = 0.6 * Math.sin(time * 0.7 + this.phase);
      ey = 0.3 * Math.sin(time * 0.53 + this.phase * 2);
    }
    const fe = 1 - Math.exp(-10 * dt);
    this.eyeX += (ex - this.eyeX) * fe;
    this.eyeY += (ey - this.eyeY) * fe;

    this.blinkWait -= dt;
    if (this.blinkWait <= 0) {
      this.blinkLeft = 0.13;
      this.blinkWait = 2.5 + Math.random() * 3.5;
    }
    if (this.blinkLeft > 0) this.blinkLeft -= dt;
  }
}

/**
 * Draws a player as a glossy slime: dark outline, a darker lower band, the
 * lit body, the pattern, a highlight and the face. `zoom` is screen pixels
 * per world unit; small bodies on screen get fewer details.
 */
export function drawSlime(g: Graphics, v: SlimeVisual, x: number, y: number, zoom: number, time: number, crown: boolean): void {
  const jelly = v.jelly;
  const R = jelly.radius;
  const sr = R * zoom;
  let base = v.color;
  if (jelly.flash > 0) base = lerpColor(base, 0xffffff, jelly.flash * 0.8);
  const outline = darken(v.color, 0.62);

  const ow = Math.min(R * 0.12, Math.max(1.3 / zoom, R * 0.055));
  const inner = 1 - ow / R;
  const fine = sr >= 24;
  jelly.tracePath(g, x, y, 1, fine);
  g.fill({ color: outline });
  if (sr < 5) {
    jelly.tracePath(g, x, y, inner, false);
    g.fill({ color: base });
    return;
  }
  jelly.tracePath(g, x, y, inner, fine);
  g.fill({ color: darken(base, 0.22) });
  // The lit part sits up and to the left, so a darker band stays at the bottom.
  jelly.tracePath(g, x - R * 0.04, y - R * 0.08, inner * 0.86, fine);
  g.fill({ color: base });

  if (sr >= 9) drawPattern(g, v, x, y, R, base);

  // Gloss.
  const ha = -2.3;
  const he = jelly.edge(ha) * R * 0.58;
  const hx = x + Math.cos(ha) * he;
  const hy = y + Math.sin(ha) * he;
  g.ellipse(hx, hy, R * 0.2, R * 0.11).fill({ color: 0xffffff, alpha: 0.5 });
  g.circle(hx + R * 0.25, hy - R * 0.05, R * 0.05).fill({ color: 0xffffff, alpha: 0.75 });

  if (sr >= 7) drawFace(g, v, x, y, R, zoom, sr, time, outline);
  if (crown && sr >= 9) drawCrown(g, jelly, x, y, R, zoom);
  if (v.dizzy > 0.05 && sr >= 10) drawDizzyStars(g, jelly, x, y, R, zoom, time, v.dizzy);
}

/** An absorbed body on its way into the absorber. */
export function drawSlimeGhost(g: Graphics, jelly: JellyBody, x: number, y: number, color: number, alpha: number): void {
  jelly.tracePath(g, x, y, 1, false);
  g.fill({ color: darken(color, 0.62), alpha });
  jelly.tracePath(g, x, y, 0.9, false);
  g.fill({ color, alpha });
}

/** Two small worried eyes on a shatter piece, looking at its owner. */
export function drawPieceEyes(g: Graphics, x: number, y: number, r: number, dirX: number, dirY: number): void {
  const er = r * 0.3;
  const fx = x + dirX * r * 0.18;
  const fy = y + dirY * r * 0.12 - r * 0.08;
  for (let s = -1; s <= 1; s += 2) {
    const ex = fx + s * r * 0.36;
    g.circle(ex, fy, er).fill({ color: 0xffffff });
    g.circle(ex + dirX * er * 0.45, fy + dirY * er * 0.45, er * 0.55).fill({ color: PUPIL });
  }
}

function polar(v: SlimeVisual, x: number, y: number, R: number, angle: number, dist: number): { px: number; py: number } {
  const d = v.jelly.edge(angle) * R * dist;
  return { px: x + Math.cos(angle) * d, py: y + Math.sin(angle) * d };
}

function drawPattern(g: Graphics, v: SlimeVisual, x: number, y: number, R: number, base: number): void {
  switch (v.pattern) {
    case 0: {
      // Bubbles inside the jelly.
      const c = lighten(base, 0.45);
      const bubbles = [
        [0.75, 0.56, 0.09],
        [1.15, 0.74, 0.05],
        [0.4, 0.72, 0.035],
      ];
      for (const [a, d, r] of bubbles) {
        const { px, py } = polar(v, x, y, R, a, d);
        g.circle(px, py, R * r).fill({ color: c, alpha: 0.75 });
      }
      break;
    }
    case 1: {
      // Spots.
      const c = darken(base, 0.2);
      const spots = [
        [0.8, 0.6, 0.15],
        [1.75, 0.68, 0.1],
        [2.45, 0.58, 0.13],
        [-0.65, 0.64, 0.1],
      ];
      for (const [a, d, r] of spots) {
        const { px, py } = polar(v, x, y, R, a, d);
        g.circle(px, py, R * r).fill({ color: c, alpha: 0.85 });
      }
      break;
    }
    case 2: {
      // A lighter belly.
      const down = v.jelly.edge(Math.PI / 2) * R;
      g.ellipse(x - R * 0.02, y + down * 0.5, R * 0.46, down * 0.28).fill({ color: lighten(base, 0.35), alpha: 0.6 });
      break;
    }
    default: {
      // Freckles (the blush is part of the face).
      const c = darken(base, 0.28);
      const dots = [
        [0.35, 0.5],
        [0.55, 0.62],
        [0.2, 0.66],
        [2.8, 0.5],
        [2.6, 0.62],
        [2.95, 0.66],
      ];
      for (const [a, d] of dots) {
        const { px, py } = polar(v, x, y, R, a, d);
        g.circle(px, py, R * 0.03).fill({ color: c, alpha: 0.8 });
      }
      break;
    }
  }
}

function drawFace(g: Graphics, v: SlimeVisual, x: number, y: number, R: number, zoom: number, sr: number, time: number, outline: number): void {
  const fear = v.fear;
  const dizzy = v.dizzy > 0.5;
  const fx = x + v.lookX * R * 0.2;
  const fy = y + v.lookY * R * 0.14 - R * 0.06;
  const er = R * (0.18 + 0.07 * fear);
  const sep = R * (0.3 + 0.03 * fear);
  const lw = Math.max(1 / zoom, er * 0.16);
  const line = Math.max(1 / zoom, er * 0.3);

  if (v.pattern === 3) {
    for (let s = -1; s <= 1; s += 2) {
      g.ellipse(fx + s * R * 0.42, fy + R * 0.17, R * 0.1, R * 0.055).fill({ color: 0xff6b9a, alpha: 0.55 });
    }
  }

  for (let s = -1; s <= 1; s += 2) {
    const ex = fx + s * sep;
    const ey = fy;
    if (dizzy) {
      g.circle(ex, ey, er).fill({ color: 0xffffff }).stroke({ width: lw, color: outline });
      const rot = time * 9 * s;
      const steps = 14;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const a = rot + t * 2.2 * TAU;
        const r = er * 0.8 * t;
        if (i === 0) g.moveTo(ex + Math.cos(a) * r, ey + Math.sin(a) * r);
        else g.lineTo(ex + Math.cos(a) * r, ey + Math.sin(a) * r);
      }
      g.stroke({ width: Math.max(0.8 / zoom, er * 0.15), color: PUPIL });
    } else if (v.eat > 0) {
      // Happy closed eyes.
      g.moveTo(ex - er * 0.85, ey + er * 0.3)
        .quadraticCurveTo(ex, ey - er * 1.0, ex + er * 0.85, ey + er * 0.3)
        .stroke({ width: line, color: PUPIL, cap: 'round' });
    } else if (v.blinking) {
      g.moveTo(ex - er * 0.85, ey)
        .quadraticCurveTo(ex, ey + er * 0.35, ex + er * 0.85, ey)
        .stroke({ width: line, color: PUPIL, cap: 'round' });
    } else {
      g.circle(ex, ey, er).fill({ color: 0xffffff }).stroke({ width: lw, color: outline });
      const pr = er * (0.56 - 0.22 * fear);
      const reach = er - pr - lw * 0.5;
      const px = ex + v.eyeX * reach;
      const py = ey + v.eyeY * reach;
      g.circle(px, py, pr).fill({ color: PUPIL });
      g.circle(px - pr * 0.35, py - pr * 0.38, pr * 0.36).fill({ color: 0xffffff });
    }
  }

  if (sr >= 14) {
    const my = fy + R * 0.24;
    const mw = Math.max(0.8 / zoom, R * 0.04);
    if (dizzy) {
      g.moveTo(fx - R * 0.12, my)
        .lineTo(fx - R * 0.06, my - R * 0.035)
        .lineTo(fx, my)
        .lineTo(fx + R * 0.06, my - R * 0.035)
        .lineTo(fx + R * 0.12, my)
        .stroke({ width: mw, color: PUPIL, cap: 'round', join: 'round' });
    } else if (v.eat > 0) {
      g.ellipse(fx, my + R * 0.01, R * 0.12, R * 0.09).fill({ color: PUPIL });
      g.ellipse(fx, my + R * 0.06, R * 0.07, R * 0.035).fill({ color: 0xff6b8b });
    } else if (fear > 0.45) {
      g.ellipse(fx, my + R * 0.02, R * 0.055, R * 0.075).fill({ color: PUPIL });
    } else {
      g.moveTo(fx - R * 0.1, my - R * 0.02)
        .quadraticCurveTo(fx, my + R * 0.07, fx + R * 0.1, my - R * 0.02)
        .stroke({ width: mw, color: PUPIL, cap: 'round' });
    }
  }

  // A sweat drop when a big one is close.
  if (fear > 0.55 && sr >= 12) {
    const sx = x - R * 0.64;
    const sy = y - R * 0.2 + Math.sin(time * 6) * R * 0.03;
    const dr = R * 0.08;
    g.moveTo(sx, sy - dr * 2.2)
      .quadraticCurveTo(sx + dr * 1.1, sy - dr * 0.2, sx, sy + dr)
      .quadraticCurveTo(sx - dr * 1.1, sy - dr * 0.2, sx, sy - dr * 2.2)
      .fill({ color: 0x8fe9ff, alpha: Math.min(1, (fear - 0.55) * 4) });
  }
}

function drawCrown(g: Graphics, jelly: JellyBody, x: number, y: number, R: number, zoom: number): void {
  const top = jelly.edge(-Math.PI / 2) * R;
  const cw = R * 0.46;
  const ch = R * 0.3;
  const by = y - top + R * 0.1;
  g.poly([
    x - cw / 2, by,
    x - cw / 2, by - ch,
    x - cw / 4, by - ch * 0.5,
    x, by - ch * 1.15,
    x + cw / 4, by - ch * 0.5,
    x + cw / 2, by - ch,
    x + cw / 2, by,
  ])
    .fill({ color: 0xffd23f })
    .stroke({ width: Math.max(1 / zoom, R * 0.03), color: 0x7a4b00, join: 'round' });
  g.circle(x, by - ch * 0.32, R * 0.04).fill({ color: 0xff4d6d });
}

function drawDizzyStars(g: Graphics, jelly: JellyBody, x: number, y: number, R: number, zoom: number, time: number, amount: number): void {
  const top = jelly.edge(-Math.PI / 2) * R;
  const size = Math.max(2.5 / zoom, R * 0.09);
  for (let k = 0; k < 3; k++) {
    const a = time * 3.2 + (k * TAU) / 3;
    const sx = x + Math.cos(a) * R * 0.5;
    const sy = y - top - R * 0.06 + Math.sin(a) * R * 0.12;
    g.star(sx, sy, 5, size, size * 0.45, a)
      .fill({ color: 0xffe14d, alpha: amount })
      .stroke({ width: Math.max(0.8 / zoom, size * 0.12), color: 0x7a5a00, alpha: amount });
  }
}
