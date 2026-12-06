import { Graphics } from 'pixi.js';
import type { Camera } from './Camera';

interface RingEffect {
  x: number;
  y: number;
  r0: number;
  r1: number;
  age: number;
  duration: number;
  color: number;
  /** Line width in screen pixels at the start. */
  width: number;
  alpha: number;
  fill: boolean;
}

interface SlashEffect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  age: number;
  duration: number;
  color: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  age: number;
  duration: number;
  size: number;
  color: number;
}

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

/**
 * Short visual effects: energy rings (compression, repulsion, magnet),
 * mass cutter slashes and small sparks. Everything is drawn into one
 * Graphics object in world space.
 */
export class Effects {
  readonly graphics = new Graphics();
  private rings: RingEffect[] = [];
  private slashes: SlashEffect[] = [];
  private sparks: Spark[] = [];

  ring(x: number, y: number, r0: number, r1: number, duration: number, color: number, width = 3, alpha = 0.8, fill = false): void {
    this.rings.push({ x, y, r0, r1, age: 0, duration, color, width, alpha, fill });
  }

  slash(x0: number, y0: number, x1: number, y1: number, color: number, duration = 0.28): void {
    this.slashes.push({ x0, y0, x1, y1, age: 0, duration, color });
  }

  burst(x: number, y: number, count: number, speed: number, size: number, color: number, duration = 0.5): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const s = speed * (0.6 + Math.random() * 0.6);
      this.sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, duration, size, color });
    }
  }

  update(dt: number): void {
    for (const r of this.rings) r.age += dt;
    for (const s of this.slashes) s.age += dt;
    for (const p of this.sparks) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const k = Math.exp(-4 * dt);
      p.vx *= k;
      p.vy *= k;
    }
    this.rings = this.rings.filter((r) => r.age < r.duration);
    this.slashes = this.slashes.filter((s) => s.age < s.duration);
    this.sparks = this.sparks.filter((p) => p.age < p.duration);
  }

  draw(cam: Camera): void {
    const g = this.graphics;
    g.clear();
    const z = cam.zoom;
    for (const r of this.rings) {
      const t = r.age / r.duration;
      const radius = r.r0 + (r.r1 - r.r0) * easeOut(t);
      const alpha = r.alpha * (1 - t);
      if (r.fill) g.circle(r.x, r.y, radius).fill({ color: r.color, alpha: alpha * 0.18 });
      g.circle(r.x, r.y, radius).stroke({ width: Math.max(0.5, r.width * (1 - t * 0.6)) / z, color: r.color, alpha });
    }
    for (const s of this.slashes) {
      const t = s.age / s.duration;
      const head = Math.min(1, t * 3);
      const tail = Math.max(0, t * 1.6 - 0.4);
      const hx = s.x0 + (s.x1 - s.x0) * head;
      const hy = s.y0 + (s.y1 - s.y0) * head;
      const tx = s.x0 + (s.x1 - s.x0) * tail;
      const ty = s.y0 + (s.y1 - s.y0) * tail;
      g.moveTo(tx, ty).lineTo(hx, hy).stroke({ width: 3 / z, color: s.color, alpha: 0.9 * (1 - t) });
    }
    for (const p of this.sparks) {
      const t = p.age / p.duration;
      g.circle(p.x, p.y, (p.size * (1 - t * 0.7)) / z).fill({ color: p.color, alpha: 1 - t });
    }
  }
}
