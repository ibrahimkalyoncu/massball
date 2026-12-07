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
 * Short visual effects: energy rings (compression, repulsion, shatter) and
 * small sparks. Everything is drawn into one Graphics object in world space.
 */
export class Effects {
  readonly graphics = new Graphics();
  private rings: RingEffect[] = [];
  private sparks: Spark[] = [];

  clear(): void {
    this.rings.length = 0;
    this.sparks.length = 0;
  }

  ring(x: number, y: number, r0: number, r1: number, duration: number, color: number, width = 3, alpha = 0.8, fill = false): void {
    this.rings.push({ x, y, r0, r1, age: 0, duration, color, width, alpha, fill });
  }

  burst(x: number, y: number, count: number, speed: number, size: number, color: number, duration = 0.5): void {
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      const s = speed * (0.6 + Math.random() * 0.6);
      this.sparks.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, age: 0, duration, size, color });
    }
  }

  /** One spark with its own velocity (fire trails). */
  spark(x: number, y: number, vx: number, vy: number, size: number, color: number, duration = 0.4): void {
    this.sparks.push({ x, y, vx, vy, age: 0, duration, size, color });
  }

  update(dt: number): void {
    for (const r of this.rings) r.age += dt;
    for (const p of this.sparks) {
      p.age += dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const k = Math.exp(-4 * dt);
      p.vx *= k;
      p.vy *= k;
    }
    this.rings = this.rings.filter((r) => r.age < r.duration);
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
    for (const p of this.sparks) {
      const t = p.age / p.duration;
      g.circle(p.x, p.y, (p.size * (1 - t * 0.7)) / z).fill({ color: p.color, alpha: 1 - t });
    }
  }
}
