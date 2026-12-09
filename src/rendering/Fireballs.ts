import { Container, Graphics, Text } from 'pixi.js';
import type { GameEvent } from '../core/Events';
import type { Camera } from './Camera';
import type { Effects } from './Effects';
import { FLAME_CORE, FLAME_DEEP, FLAME_MID, FLAME_OUTER } from './Fire';

type FireballEvent = Extract<GameEvent, { type: 'fireball' }>;
type BlastEvent = Extract<GameEvent, { type: 'fireballBlast' }>;

const TAU = Math.PI * 2;
/** Outline points of a flame layer. */
const POINTS = 48;
/** Seconds of the blast flash. */
const BLAST_TIME = 0.8;
/** Seconds the fireball grows out of the closed loop. */
const GROW_TIME = 0.3;
/**
 * A fireball goes this long (s) after its time when its blast event does not
 * come (online: the blast was outside the area the server sends).
 */
const LATE_TIME = 0.6;
/** Seconds the countdown number pops (it starts bigger). */
const POP_TIME = 0.3;
const SMOKE_COLOR = 0x9a8fb5;
/** Number colors: 1 is red, 2 orange, 3 yellow. */
const COUNT_COLORS = [0xff4a3a, FLAME_MID, FLAME_CORE];
const NUMBER_FONT = 96;
const NOTE_FONT = 22;
const FONT_FAMILY = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

interface Ball {
  id: number;
  ownerId: number;
  x: number;
  y: number;
  radius: number;
  reach: number;
  /** World time of the blast, and the length of the whole countdown. */
  explodeAt: number;
  fuse: number;
  /** The number on it, and the render time when it changed (the number pops). */
  count: number;
  countAt: number;
  /** Render time when it came. */
  bornAt: number;
  trapped: number[];
  /** Flicker phase. */
  phase: number;
}

interface BlastFx {
  x: number;
  y: number;
  radius: number;
  reach: number;
  age: number;
}

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

/**
 * Fire mode: the fireballs of closed flame rings and their blasts. Each
 * fireball is a ball of flame that fills its circle, with a dashed ring at the
 * reach of its blast and a big countdown number over it (screen space, in
 * `labels`). It beats faster as the blast comes near. Built from the
 * 'fireball' and 'fireballBlast' events, so it looks the same offline and
 * online. The countdown uses the world time (`now`: it stops while the game
 * is paused); the flames use the render time (`time`). Drawn under the
 * bodies, so a trapped player stays visible.
 */
export class Fireballs {
  readonly graphics = new Graphics();
  /** The countdown numbers (screen space). */
  readonly labels = new Container();
  private balls: Ball[] = [];
  private blasts: BlastFx[] = [];
  private readonly numbers: Text[] = [];
  private note: Text | null = null;
  private readonly fuse: number;

  /** `fuse`: seconds of a whole countdown (fire.ring.fuse). */
  constructor(fuse: number) {
    this.fuse = fuse;
  }

  clear(): void {
    this.balls.length = 0;
    this.blasts.length = 0;
    this.graphics.clear();
    for (const t of this.numbers) t.visible = false;
    if (this.note) this.note.visible = false;
  }

  /** A 'fireball' event at world time `now`: a new fireball, or the next number of its countdown. */
  count(e: FireballEvent, now: number, time: number): void {
    const count = Math.max(1, Math.ceil(e.left - 1e-3));
    let b = this.balls.find((x) => x.id === e.id);
    if (!b) {
      b = {
        id: e.id,
        ownerId: e.playerId,
        x: e.x,
        y: e.y,
        radius: e.radius,
        reach: e.reach,
        explodeAt: now + e.left,
        fuse: Math.max(e.left, this.fuse, 0.1),
        count,
        countAt: time,
        bornAt: time,
        trapped: e.trapped,
        phase: (e.id * 2.39996) % TAU,
      };
      this.balls.push(b);
      return;
    }
    b.explodeAt = now + e.left;
    b.trapped = e.trapped;
    if (count !== b.count) {
      b.count = count;
      b.countAt = time;
    }
  }

  /** A 'fireballBlast' event: the fireball goes and its blast flies out to the reach. */
  blast(e: BlastEvent, effects: Effects): void {
    this.balls = this.balls.filter((b) => b.id !== e.id);
    const { x, y, radius: R, reach } = e;
    this.blasts.push({ x, y, radius: R, reach, age: 0 });
    // Sparks reach about a quarter of their start speed: the flames fly out to the blast edge.
    effects.burst(x, y, 44, reach * 3.6, 7, FLAME_MID, 0.75);
    effects.burst(x, y, 26, reach * 2.6, 6, FLAME_CORE, 0.55);
    effects.burst(x, y, 18, reach * 1.6, 7, SMOKE_COLOR, 1.1);
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * TAU + Math.random() * 0.15;
      const speed = reach * (2.4 + Math.random() * 1.6);
      effects.spark(x + Math.cos(a) * R, y + Math.sin(a) * R, Math.cos(a) * speed, Math.sin(a) * speed, 5 + Math.random() * 4, i % 3 === 0 ? FLAME_CORE : FLAME_OUTER, 0.5 + Math.random() * 0.3);
    }
    effects.ring(x, y, R, reach, 0.55, FLAME_OUTER, 10, 0.95);
    effects.ring(x, y, R * 0.5, reach * 0.8, 0.4, 0xffffff, 5, 0.85);
  }

  /** The fireball that traps player `id`, or null. */
  trapping(id: number): { x: number; y: number; radius: number } | null {
    if (id < 0) return null;
    for (const b of this.balls) if (b.trapped.includes(id)) return b;
    return null;
  }

  /** True when player `id` is trapped in a fireball that explodes within `seconds` (but not yet). */
  blastWithin(id: number, now: number, seconds: number): boolean {
    for (const b of this.balls) {
      const left = b.explodeAt - now;
      if (left > 0 && left <= seconds && b.trapped.includes(id)) return true;
    }
    return false;
  }

  /** Flames rise from the fireballs; old blasts and late fireballs go. */
  update(now: number, dt: number, effects: Effects, cam: Camera): void {
    this.balls = this.balls.filter((b) => now < b.explodeAt + LATE_TIME);
    for (const b of this.balls) {
      if (!cam.circleVisible(b.x, b.y, b.radius)) continue;
      let sparks = (10 + b.radius * 0.08) * dt;
      while (sparks > 0) {
        if (sparks < 1 && Math.random() > sparks) break;
        sparks--;
        const a = Math.random() * TAU;
        const r = b.radius * Math.sqrt(Math.random());
        const s = 40 + Math.random() * 90;
        effects.spark(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r, Math.cos(a) * s, Math.sin(a) * s - 40, 3 + Math.random() * 4, Math.random() < 0.5 ? FLAME_CORE : FLAME_MID, 0.4 + Math.random() * 0.3);
      }
    }
    for (const f of this.blasts) f.age += dt;
    this.blasts = this.blasts.filter((f) => f.age < BLAST_TIME);
  }

  draw(cam: Camera, now: number, time: number): void {
    const g = this.graphics;
    g.clear();
    const z = cam.zoom;
    for (const b of this.balls) {
      if (cam.circleVisible(b.x, b.y, b.reach)) this.drawBall(g, b, z, now, time);
    }
    for (const f of this.blasts) {
      if (cam.circleVisible(f.x, f.y, f.reach)) this.drawBlast(g, f, z);
    }
  }

  /**
   * The countdown numbers over the fireballs. `local`: the player of this
   * screen (null: none). A trapped local player gets a note under the number;
   * `pushHint`: it says to push now (a push shields it from the blast).
   */
  drawLabels(cam: Camera, time: number, local: { id: number; x: number; y: number } | null, pushHint: boolean): void {
    let used = 0;
    let noted = false;
    const resolution = Math.min(2, window.devicePixelRatio || 1);
    for (const b of this.balls) {
      if (!cam.circleVisible(b.x, b.y, b.radius)) continue;
      let t = this.numbers[used];
      if (!t) {
        t = new Text({
          text: '',
          style: { fontFamily: FONT_FAMILY, fontSize: NUMBER_FONT, fontWeight: '900', fill: 0xffffff, stroke: { color: 0x2a0a06, width: 12, join: 'round' } },
          resolution,
        });
        t.anchor.set(0.5);
        this.numbers[used] = t;
        this.labels.addChild(t);
      }
      used++;
      const text = String(b.count);
      if (t.text !== text) t.text = text;
      const screenR = b.radius * cam.zoom;
      const since = time - b.countAt;
      const pop = since < POP_TIME ? 1 + 0.6 * (1 - since / POP_TIME) ** 2 : 1;
      const grow = Math.min(1, (time - b.bornAt) / GROW_TIME);
      const height = Math.max(54, Math.min(170, screenR * 1.1));
      t.scale.set((height / NUMBER_FONT) * pop * (0.5 + 0.5 * grow));
      t.tint = COUNT_COLORS[Math.min(COUNT_COLORS.length, b.count) - 1];
      const trapped = local !== null && b.trapped.includes(local.id);
      // A trapped local player sits in the middle: the number goes up, off its body.
      const y = trapped ? b.y - b.radius * 0.55 : b.y;
      t.position.set(cam.worldToScreenX(b.x), cam.worldToScreenY(y));
      t.alpha = 0.92;
      t.visible = true;
      if (trapped && !noted) {
        noted = true;
        const note = this.noteText(resolution);
        const msg = pushHint ? 'Trapped! Push now to shield' : 'Trapped!';
        if (note.text !== msg) note.text = msg;
        note.position.set(t.position.x, t.position.y + (height * 0.5 + 8) * Math.min(pop, 1.1));
        note.visible = true;
      }
    }
    for (let i = used; i < this.numbers.length; i++) this.numbers[i].visible = false;
    if (!noted && this.note) this.note.visible = false;
  }

  private noteText(resolution: number): Text {
    if (!this.note) {
      this.note = new Text({
        text: '',
        style: { fontFamily: FONT_FAMILY, fontSize: NOTE_FONT, fontWeight: '800', fill: 0xffffff, stroke: { color: 0x2a0a06, width: 5, join: 'round' } },
        resolution,
      });
      this.note.anchor.set(0.5, 0);
      this.labels.addChild(this.note);
    }
    return this.note;
  }

  private drawBall(g: Graphics, b: Ball, zoom: number, now: number, time: number): void {
    const left = Math.max(0, b.explodeAt - now);
    // 0 when it forms, 1 at the blast: it beats faster and glows hotter.
    const urge = Math.min(1, Math.max(0, 1 - left / b.fuse));
    const grow = easeOut(Math.min(1, (time - b.bornAt) / GROW_TIME));
    const beat = Math.sin(time * (5 + 16 * urge) + b.phase);
    const R = b.radius * (0.55 + 0.45 * grow) * (1 + 0.035 * beat);
    const ph = b.phase;

    // The reach of the blast: a faint area and a dashed ring that turns.
    const warn = 0.3 + 0.25 * urge + 0.1 * beat;
    g.circle(b.x, b.y, b.reach).fill({ color: FLAME_DEEP, alpha: (0.04 + 0.06 * urge) * grow });
    const dashes = 40;
    const turn = time * 0.25 + ph;
    for (let i = 0; i < dashes; i++) {
      const a0 = turn + (i / dashes) * TAU;
      g.moveTo(b.x + Math.cos(a0) * b.reach, b.y + Math.sin(a0) * b.reach).arc(b.x, b.y, b.reach, a0, a0 + (TAU / dashes) * 0.55);
    }
    g.stroke({ width: (2.5 + 1.5 * urge) / zoom, color: FLAME_OUTER, alpha: warn * grow, cap: 'round' });

    // The ball: a glow, then flame layers with moving edges, hotter to the middle.
    g.circle(b.x, b.y, R * 1.28).fill({ color: FLAME_DEEP, alpha: 0.18 });
    this.blob(g, b.x, b.y, R * 1.08, 7, 0.06, time, ph);
    g.fill({ color: FLAME_OUTER, alpha: 0.55 });
    this.blob(g, b.x, b.y, R * 0.84, 5, 0.08, time * 1.3, ph + 1.3);
    g.fill({ color: FLAME_MID, alpha: 0.55 });
    this.blob(g, b.x, b.y, R * 0.56, 4, 0.1, time * 1.7, ph + 2.6);
    g.fill({ color: FLAME_CORE, alpha: 0.5 + 0.15 * urge });
    g.circle(b.x, b.y, R * (0.18 + 0.22 * urge)).fill({ color: 0xffffff, alpha: 0.3 + 0.35 * urge });
    // Flames swirl around inside.
    for (let j = 0; j < 4; j++) {
      const a = time * (1.4 + 0.8 * urge) + (j / 4) * TAU + ph;
      const r = R * (0.5 + 0.14 * Math.sin(time * 2.1 + j * 1.9));
      g.moveTo(b.x + Math.cos(a) * r, b.y + Math.sin(a) * r).arc(b.x, b.y, r, a, a + 0.9);
    }
    g.stroke({ width: R * 0.07, color: FLAME_CORE, alpha: 0.4, cap: 'round' });

    // The edge is a wall for the players inside.
    g.circle(b.x, b.y, R).stroke({ width: (3 + 1.5 * (beat + 1)) / zoom, color: FLAME_CORE, alpha: 0.95 });
    g.circle(b.x, b.y, R).stroke({ width: 1.5 / zoom, color: 0xffffff, alpha: 0.6 });
    // The countdown: an arc for the time left.
    const arcR = R + 8 / zoom;
    const start = -Math.PI / 2;
    const k = Math.min(1, left / b.fuse);
    if (k > 0.002) {
      g.moveTo(b.x + Math.cos(start) * arcR, b.y + Math.sin(start) * arcR)
        .arc(b.x, b.y, arcR, start, start + k * TAU)
        .stroke({ width: 5 / zoom, color: 0xffffff, alpha: 0.85, cap: 'round' });
    }
  }

  private drawBlast(g: Graphics, f: BlastFx, zoom: number): void {
    const t = f.age / BLAST_TIME;
    const fade = 1 - t;
    const r = f.radius + (f.reach - f.radius) * easeOut(t);
    g.circle(f.x, f.y, r).fill({ color: FLAME_MID, alpha: 0.45 * fade * fade });
    g.circle(f.x, f.y, f.radius * (1 + 0.5 * easeOut(t))).fill({ color: FLAME_CORE, alpha: 0.6 * fade * fade * fade });
    g.circle(f.x, f.y, f.radius * 0.6 * (1 + t)).fill({ color: 0xffffff, alpha: 0.7 * fade ** 4 });
    g.circle(f.x, f.y, r).stroke({ width: (4 + 12 * fade) / zoom, color: FLAME_OUTER, alpha: 0.9 * fade });
    g.circle(f.x, f.y, r * 0.92).stroke({ width: (2 + 4 * fade) / zoom, color: 0xffffff, alpha: 0.6 * fade * fade });
  }

  /** A closed flame outline around (x, y): radius `r`, `waves` bumps that move, by `amp` of the radius. */
  private blob(g: Graphics, x: number, y: number, r: number, waves: number, amp: number, time: number, phase: number): void {
    for (let i = 0; i < POINTS; i++) {
      const a = (i / POINTS) * TAU;
      const w = 1 + amp * (0.6 * Math.sin(a * waves + time * 4.3 + phase) + 0.4 * Math.sin(a * (waves + 3) - time * 6.1 + phase * 1.7));
      const px = x + Math.cos(a) * r * w;
      const py = y + Math.sin(a) * r * w;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
  }
}
