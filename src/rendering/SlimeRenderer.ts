import { Matrix, type Graphics, type Texture } from 'pixi.js';
import { darken, lerpColor, lighten } from './Colors';
import { createGooNeck, gooNeck, traceGooNeck } from './Goo';
import { JellyBody } from './JellyRenderer';
import { SHEEN_SIZE } from './Textures';

/** Number of face variants (one in four players has blushing cheeks). */
export const PATTERN_COUNT = 4;

const PUPIL = 0x1a1030;
const TAU = Math.PI * 2;
/** Stone mode: the body color moves toward this gray. */
export const STONE_COLOR = 0x8d8fa6;
/** A burning body glows toward this color. */
const BURN_TINT = 0xff6a2a;
/** Chewing after a bite or a swallowed player: seconds, and chews per second. Then a burp. */
export const CHEW_TIME = 0.95;
const CHEW_RATE = 4;
const BURP_TIME = 0.75;
/** Seconds of the hurt face after a bite. */
export const HURT_TIME = 0.7;
const CHEEK = 0xff6b9a;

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
  /** Where the wet sheen sits on this body (reused every frame). */
  readonly sheenMatrix = new Matrix();
  /** Countdown to the next droplet that comes off a tail. */
  dripTimer = Math.random() * 0.6;
  /** Seconds of the happy (eating) face that are left. */
  eat = 0;
  /** Seconds of chewing left (after a bite or a swallowed player); a burp follows. */
  chew = 0;
  /** Seconds of the burp left. */
  burp = 0;
  /** Seconds of the hurt face left (this body was bitten). */
  hurt = 0;
  private chewBeat = 0;
  /** 0..1: shattered and dizzy. */
  dizzy = 0;
  /** 0..1: stone mode (smoothed; it flickers when the stone time runs out). */
  stone = 0;
  /** 0..1: blazing (fire mode), and burning after a blazing player touched it (smoothed). */
  blaze = 0;
  burn = 0;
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

  /** Chews (cheeks puff, the body bobs at each chew), then burps. */
  startChew(): void {
    this.chew = CHEW_TIME;
    this.burp = 0;
    this.chewBeat = 0;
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
    if (this.hurt > 0) this.hurt = Math.max(0, this.hurt - dt);
    if (this.chew > 0) {
      this.chew -= dt;
      const beat = Math.floor((CHEW_TIME - this.chew) * CHEW_RATE);
      if (beat > this.chewBeat) {
        this.chewBeat = beat;
        this.jelly.pulse(0.35);
      }
      if (this.chew <= 0) {
        this.chew = 0;
        this.burp = BURP_TIME;
        this.jelly.pulse(1.1);
      }
    } else if (this.burp > 0) {
      this.burp = Math.max(0, this.burp - dt);
    }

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

/** Something the body is joined to by a liquid neck: food it pulls in, a droplet that comes off. */
export interface GooLink {
  x: number;
  y: number;
  radius: number;
  /** 0..1: how much of the blob the neck holds. */
  spread: number;
  /** How far (in radii of the blob) the neck stretches before it is gone. */
  reach: number;
}

const neck = createGooNeck();

/** Size of one sheen tile on a body, in body radii. */
const SHEEN_TILE = 1.3;
/** How fast the sheen flows over the body (tiles per second). */
const SHEEN_FLOW = 0.045;

/**
 * Draws a player as glossy goo, seen from above: a saturated rim, light that
 * goes through the goo and collects on the far side (bottom right), the body
 * color, a brighter middle, a wet surface that slowly flows, a thin bright
 * edge, highlights and the face. The links get liquid necks that merge into
 * the body. `zoom` is screen pixels per world unit; small bodies on screen get
 * fewer details.
 */
export function drawSlime(
  g: Graphics,
  v: SlimeVisual,
  x: number,
  y: number,
  zoom: number,
  time: number,
  crown: boolean,
  links: readonly GooLink[],
  linkCount: number,
  sheen: Texture | null,
): void {
  const jelly = v.jelly;
  const R = jelly.radius;
  const sr = R * zoom;
  const stone = v.stone;
  let color = stone > 0 ? lerpColor(v.color, STONE_COLOR, 0.6 * stone) : v.color;
  if (v.burn > 0) color = lerpColor(color, BURN_TINT, (0.3 + 0.1 * Math.sin(time * 11)) * v.burn);
  let base = color;
  if (jelly.flash > 0) base = lerpColor(base, 0xffffff, jelly.flash * 0.8);
  const rim = darken(color, 0.3 + 0.12 * stone);
  const fine = sr >= 24;

  // Necks in the rim color, under the body.
  for (let i = 0; i < linkCount; i++) drawNeck(g, jelly, x, y, R, links[i], 1, 1, rim);
  jelly.tracePath(g, x, y, 1, fine);
  g.fill({ color: rim });
  if (sr < 5) {
    jelly.tracePath(g, x, y, 0.82, false);
    g.fill({ color: base });
    return;
  }
  if (sr >= 9) {
    // Caustic: a bright crescent inside the far edge.
    jelly.tracePath(g, x + R * 0.04, y + R * 0.05, 0.88, fine);
    g.fill({ color: lighten(base, 0.42) });
  }
  jelly.tracePath(g, x - R * 0.02, y - R * 0.03, 0.86, fine);
  g.fill({ color: base });
  // The necks again inside the rim, so the goo flows into the body without a seam.
  for (let i = 0; i < linkCount; i++) drawNeck(g, jelly, x, y, R, links[i], 0.86, 0.72, base);

  if (sr >= 9) {
    // A brighter middle, as if the goo were lit from inside.
    jelly.tracePath(g, x - R * 0.1, y - R * 0.12, 0.56, false);
    g.fill({ color: lighten(base, 0.25), alpha: 0.45 });
    jelly.tracePath(g, x - R * 0.16, y - R * 0.18, 0.3, false);
    g.fill({ color: lighten(base, 0.45), alpha: 0.35 });
  }

  if (stone > 0.02 && sr >= 9) drawStoneSurface(g, v, x, y, R, zoom, base, stone);

  if (sheen && sr >= 12 && stone < 0.98) {
    // Wet surface: the sheen tile in world space, moving with the body and
    // flowing slowly over it.
    const tile = R * SHEEN_TILE;
    const k = tile / SHEEN_SIZE;
    const flow = ((time * SHEEN_FLOW) % 1) * tile;
    v.sheenMatrix.set(k, 0, 0, k, x - flow + v.phase * tile, y + v.phase * tile * 0.6);
    jelly.tracePath(g, x, y, 0.92, fine);
    g.fill({ texture: sheen, matrix: v.sheenMatrix, textureSpace: 'global', alpha: 0.6 * (1 - stone) });
  }

  if (sr >= 14) {
    // Thin bright edge.
    jelly.tracePath(g, x, y, 0.975, fine);
    g.stroke({ width: Math.max(1 / zoom, R * 0.022), color: lighten(base, 0.6), alpha: 0.5 });
  }
  if (sr >= 10) {
    // Highlight along the lit edge (top left).
    const steps = 8;
    for (let i = 0; i <= steps; i++) {
      const a = SPEC_FROM + ((SPEC_TO - SPEC_FROM) * i) / steps;
      const d = jelly.edge(a) * R * 0.84;
      const px = x + Math.cos(a) * d;
      const py = y + Math.sin(a) * d;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.stroke({ width: R * 0.06, color: 0xffffff, alpha: 0.5, cap: 'round', join: 'round' });
  }

  // Gloss.
  const ha = -2.3;
  const he = jelly.edge(ha) * R * 0.58;
  const hx = x + Math.cos(ha) * he;
  const hy = y + Math.sin(ha) * he;
  const gloss = 1 - 0.75 * stone;
  g.ellipse(hx, hy, R * 0.2, R * 0.11).fill({ color: 0xffffff, alpha: 0.55 * gloss });
  g.circle(hx + R * 0.25, hy - R * 0.05, R * 0.05).fill({ color: 0xffffff, alpha: 0.8 * gloss });

  if (sr >= 7) drawFace(g, v, x, y, R, zoom, sr, time, darken(v.color, 0.62));
  if (crown && sr >= 9) drawCrown(g, jelly, x, y, R, zoom);
  if (v.dizzy > 0.05 && sr >= 10) drawDizzyStars(g, jelly, x, y, R, zoom, time, v.dizzy);
}

/** 0..1 pseudo-random value that stays the same for a body (k = which value). */
function fixedRandom(phase: number, k: number): number {
  const s = Math.sin(k * 12.9898 + phase * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * Stone mode: flat chips that catch the light on the lit side, and cracks
 * that run from the edge into the body. The layout is fixed for each body.
 */
function drawStoneSurface(g: Graphics, v: SlimeVisual, x: number, y: number, R: number, zoom: number, base: number, stone: number): void {
  const jelly = v.jelly;
  const ph = v.phase;
  // Chips: small flat facets, lighter on the top left (lit) side.
  for (let k = 0; k < 5; k++) {
    const a = ph * 1.7 + k * 1.31 + fixedRandom(ph, k) * 0.6;
    const d = R * (0.3 + 0.45 * fixedRandom(ph, k + 10));
    const cx = x + Math.cos(a) * d;
    const cy = y + Math.sin(a) * d;
    const size = R * (0.1 + 0.07 * fixedRandom(ph, k + 20));
    const lit = -Math.cos(a + 2.3);
    const rot = fixedRandom(ph, k + 30) * TAU;
    for (let i = 0; i < 4; i++) {
      const b = rot + (i / 4) * TAU + (i % 2) * 0.35;
      const r = size * (i % 2 === 0 ? 1 : 0.62);
      if (i === 0) g.moveTo(cx + Math.cos(b) * r, cy + Math.sin(b) * r);
      else g.lineTo(cx + Math.cos(b) * r, cy + Math.sin(b) * r);
    }
    g.closePath();
    g.fill({ color: lit > 0 ? lighten(base, 0.28) : darken(base, 0.18), alpha: (0.35 + 0.25 * Math.abs(lit)) * stone });
  }
  // Cracks: from the edge inward, with a small branch.
  const crack = darken(base, 0.55);
  const width = Math.max(1 / zoom, R * 0.035);
  for (let k = 0; k < 4; k++) {
    let a = ph + (k / 4) * TAU + (fixedRandom(ph, k + 40) - 0.5) * 0.9;
    let px = x + Math.cos(a) * jelly.edge(a) * R * 0.9;
    let py = y + Math.sin(a) * jelly.edge(a) * R * 0.9;
    g.moveTo(px, py);
    let dir = a + Math.PI;
    const steps = 2 + Math.floor(fixedRandom(ph, k + 50) * 2);
    let branchX = px;
    let branchY = py;
    for (let i = 0; i < steps; i++) {
      dir += (fixedRandom(ph, k * 7 + i + 60) - 0.5) * 1.1;
      const len = R * (0.16 + 0.1 * fixedRandom(ph, k * 7 + i + 70));
      px += Math.cos(dir) * len;
      py += Math.sin(dir) * len;
      g.lineTo(px, py);
      if (i === 0) {
        branchX = px;
        branchY = py;
      }
    }
    g.moveTo(branchX, branchY);
    a = dir + (fixedRandom(ph, k + 80) > 0.5 ? 0.9 : -0.9);
    g.lineTo(branchX + Math.cos(a) * R * 0.14, branchY + Math.sin(a) * R * 0.14);
    g.stroke({ width, color: crack, alpha: 0.75 * stone, cap: 'round', join: 'round' });
  }
}

/** Highlight arc on the lit edge (radians; -pi/2 is up). */
const SPEC_FROM = -2.75;
const SPEC_TO = -1.6;

function drawNeck(g: Graphics, jelly: JellyBody, x: number, y: number, R: number, link: GooLink, bodyScale: number, blobScale: number, color: number): void {
  const r1 = jelly.edge(Math.atan2(link.y - y, link.x - x)) * R * bodyScale;
  if (!gooNeck(neck, x, y, r1, link.x, link.y, link.radius * blobScale, link.reach / blobScale, link.spread)) return;
  traceGooNeck(g, neck);
  g.fill({ color });
}

/** A loose goo droplet: rim, body and a glint. */
export function drawDroplet(g: Graphics, x: number, y: number, r: number, color: number, alpha: number): void {
  g.circle(x, y, r).fill({ color: darken(color, 0.3), alpha });
  g.circle(x - r * 0.08, y - r * 0.1, r * 0.78).fill({ color, alpha });
  g.circle(x - r * 0.32, y - r * 0.34, r * 0.22).fill({ color: 0xffffff, alpha: 0.8 * alpha });
}

/**
 * An absorbed body on its way into the absorber, joined to it by a liquid
 * neck while they are apart.
 */
export function drawSlimeGhost(
  g: Graphics,
  jelly: JellyBody,
  x: number,
  y: number,
  color: number,
  alpha: number,
  intoX: number,
  intoY: number,
  intoRadius: number,
): void {
  const rim = darken(color, 0.3);
  const r = jelly.radius;
  if (gooNeck(neck, intoX, intoY, intoRadius * 0.95, x, y, r, 2, 0.6)) {
    traceGooNeck(g, neck);
    g.fill({ color: rim, alpha });
  }
  jelly.tracePath(g, x, y, 1, false);
  g.fill({ color: rim, alpha });
  jelly.tracePath(g, x - r * 0.02, y - r * 0.03, 0.86, false);
  g.fill({ color, alpha });
  if (gooNeck(neck, intoX, intoY, intoRadius * 0.85, x, y, r * 0.8, 2.5, 0.6)) {
    traceGooNeck(g, neck);
    g.fill({ color, alpha });
  }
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
    } else if (v.hurt > 0) {
      // Squeezed shut: > <
      const k = er * 0.75;
      g.moveTo(ex + s * k, ey - k * 0.75)
        .lineTo(ex - s * k * 0.55, ey)
        .lineTo(ex + s * k, ey + k * 0.75)
        .stroke({ width: line, color: PUPIL, cap: 'round', join: 'round' });
    } else if (v.eat > 0 || v.chew > 0 || v.burp > 0) {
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
    } else if (v.hurt > 0) {
      // Ouch: a small open mouth that trembles.
      const tremble = Math.sin(time * 40) * R * 0.008;
      g.ellipse(fx + tremble, my + R * 0.02, R * 0.06, R * 0.075).fill({ color: PUPIL });
    } else if (v.chew > 0) {
      // Munching: the mouth opens and shuts, the cheeks puff when it is shut.
      const open = 0.5 - 0.5 * Math.cos((CHEW_TIME - v.chew) * CHEW_RATE * TAU);
      const cheek = R * (0.075 + 0.045 * (1 - open));
      for (let s = -1; s <= 1; s += 2) {
        g.circle(fx + s * R * 0.2, my - R * 0.005, cheek).fill({ color: lighten(v.color, 0.35), alpha: 0.9 });
        g.circle(fx + s * R * 0.21, my + R * 0.01, cheek * 0.55).fill({ color: CHEEK, alpha: 0.35 });
      }
      g.ellipse(fx, my + R * 0.01, R * 0.1, R * (0.012 + 0.065 * open)).fill({ color: PUPIL });
      if (open > 0.5) g.ellipse(fx, my + R * (0.01 + 0.04 * open), R * 0.055, R * 0.022 * open).fill({ color: 0xff6b8b });
    } else if (v.burp > 0) {
      // Burp: a round mouth that opens wide, then closes.
      const u = 1 - v.burp / BURP_TIME;
      const o = Math.sin(Math.PI * Math.min(1, u * 1.3));
      g.ellipse(fx, my + R * 0.015, R * (0.05 + 0.04 * o), R * (0.03 + 0.08 * o)).fill({ color: PUPIL });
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

  if (v.burp > 0 && sr >= 10) {
    // The burp: a bubble that pops out of the mouth, grows and floats off.
    const u = 1 - v.burp / BURP_TIME;
    const my = fy + R * 0.24;
    for (let b = 0; b < 2; b++) {
      const w = Math.max(0, Math.min(1, (u - b * 0.18) / 0.82));
      if (w <= 0) continue;
      const br = R * (b === 0 ? 0.06 + 0.14 * w : 0.04 + 0.07 * w);
      const bx = fx + R * (b === 0 ? 0.08 + 0.3 * w : -0.06 + 0.12 * w);
      const by = my - R * (0.06 + (b === 0 ? 0.62 : 0.45) * w);
      const a = Math.min(1, (1 - w) * 2.5);
      g.circle(bx, by, br)
        .fill({ color: 0xffffff, alpha: 0.16 * a })
        .stroke({ width: Math.max(1 / zoom, br * 0.12), color: 0xffffff, alpha: 0.75 * a });
      g.circle(bx - br * 0.35, by - br * 0.35, br * 0.22).fill({ color: 0xffffff, alpha: 0.8 * a });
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
