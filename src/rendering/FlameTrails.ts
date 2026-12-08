import { Graphics } from 'pixi.js';
import type { Camera } from './Camera';
import type { Effects } from './Effects';
import { FLAME_CORE, FLAME_DEEP, FLAME_MID, FLAME_OUTER } from './Fire';

/** Seconds a point may be older than the one before it and still join it (else the trail starts again). */
const MAX_GAP = 0.25;
/** Seconds of the blast of a closed ring. */
const BLAST_TIME = 0.65;
/** Embers per second that rise from one trail. */
const EMBERS_PER_SECOND = 14;
const SMOKE_COLOR = 0x9a8fb5;

interface Trail {
  /** x, y, time, width quadruples, oldest first. A negative width starts a new piece of trail. */
  points: number[];
  /** Render time until which this player leaves no trail (after a ring). */
  quietUntil: number;
}

interface Blast {
  points: number[];
  x: number;
  y: number;
  age: number;
}

interface Layer {
  /** Width as a share of the body radius. */
  width: number;
  color: number;
  alpha: number;
}

const LAYERS: readonly Layer[] = [
  { width: 1.25, color: FLAME_DEEP, alpha: 0.3 },
  { width: 0.85, color: FLAME_OUTER, alpha: 0.5 },
  { width: 0.5, color: FLAME_MID, alpha: 0.7 },
  { width: 0.2, color: FLAME_CORE, alpha: 0.85 },
];

const easeOut = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t);

/**
 * Fire mode: the flame trail behind each blazing player, and the blast of a
 * closed flame ring. The trail is built from the drawn positions, so it looks
 * the same offline and online; the simulation keeps its own trail
 * (FlameRingSystem). Drawn under the bodies.
 */
export class FlameTrails {
  readonly graphics = new Graphics();
  private readonly trails = new Map<number, Trail>();
  private blasts: Blast[] = [];
  private readonly life: number;
  private readonly cooldown: number;
  private readonly step: number;

  /** `life`: seconds a trail point stays; `cooldown`: seconds without a trail after a ring. */
  constructor(life: number, cooldown: number, step: number) {
    this.life = life;
    this.cooldown = cooldown;
    this.step = step;
  }

  clear(): void {
    this.trails.clear();
    this.blasts.length = 0;
    this.graphics.clear();
  }

  /** A blazing player drawn at (x, y) with body radius `radius`, at render time `time`. */
  record(id: number, x: number, y: number, radius: number, time: number): void {
    let trail = this.trails.get(id);
    if (!trail) {
      trail = { points: [], quietUntil: 0 };
      this.trails.set(id, trail);
    }
    if (time < trail.quietUntil) return;
    const pts = trail.points;
    const n = pts.length;
    if (n >= 4) {
      const dx = x - pts[n - 4];
      const dy = y - pts[n - 3];
      const joined = time - pts[n - 2] <= MAX_GAP;
      if (joined && dx * dx + dy * dy < this.step * this.step) return;
      pts.push(x, y, time, joined ? radius : -radius);
    } else {
      pts.push(x, y, time, -radius);
    }
  }

  /** A flame ring closed: the trail of its player becomes a blast. */
  ring(playerId: number, x: number, y: number, radius: number, points: readonly number[], time: number, effects: Effects): void {
    const trail = this.trails.get(playerId);
    if (trail) {
      // The trail goes up in flames along its whole length.
      const pts = trail.points;
      for (let i = 0; i < pts.length; i += 8) {
        effects.spark(pts[i], pts[i + 1], (Math.random() - 0.5) * 160, (Math.random() - 0.5) * 160, 3 + Math.random() * 3, FLAME_MID, 0.4 + Math.random() * 0.3);
      }
      pts.length = 0;
      trail.quietUntil = time + this.cooldown;
    } else {
      this.trails.set(playerId, { points: [], quietUntil: time + this.cooldown });
    }
    this.blasts.push({ points: points.slice(), x, y, age: 0 });
    // Flames fly out from the whole loop.
    for (let i = 0; i < points.length; i += 2) {
      const dx = points[i] - x;
      const dy = points[i + 1] - y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const speed = 220 + Math.random() * 260;
      const color = i % 4 === 0 ? FLAME_CORE : FLAME_OUTER;
      effects.spark(points[i], points[i + 1], (dx / d) * speed, (dy / d) * speed, 4 + Math.random() * 4, color, 0.45 + Math.random() * 0.35);
    }
    effects.burst(x, y, 36, 320 + radius * 2.5, 6, FLAME_MID, 0.6);
    effects.burst(x, y, 18, 200 + radius * 1.5, 5, FLAME_CORE, 0.45);
    effects.burst(x, y, 14, 140 + radius, 5, SMOKE_COLOR, 0.9);
    effects.ring(x, y, radius * 0.4, radius * 1.9, 0.5, FLAME_OUTER, 8, 0.9);
    effects.ring(x, y, radius * 0.2, radius * 1.2, 0.35, 0xffffff, 4, 0.85);
  }

  /** Old points go; embers rise from the trails. */
  update(time: number, dt: number, effects: Effects): void {
    const oldest = time - this.life;
    for (const [id, trail] of this.trails) {
      const pts = trail.points;
      let drop = 0;
      while (drop < pts.length && pts[drop + 2] < oldest) drop += 4;
      if (drop > 0) {
        pts.splice(0, drop);
        if (pts.length > 0) pts[3] = -Math.abs(pts[3]);
      }
      if (pts.length === 0) {
        if (time >= trail.quietUntil) this.trails.delete(id);
        continue;
      }
      let embers = EMBERS_PER_SECOND * dt;
      while (embers > 0) {
        if (embers < 1 && Math.random() > embers) break;
        embers--;
        const i = Math.floor(Math.random() * (pts.length / 4)) * 4;
        const k = 1 - (time - pts[i + 2]) / this.life;
        const a = Math.random() * Math.PI * 2;
        const s = 40 + Math.random() * 70;
        effects.spark(pts[i], pts[i + 1], Math.cos(a) * s, Math.sin(a) * s, 2 + 3 * k, Math.random() < 0.5 ? FLAME_CORE : FLAME_MID, 0.35 + 0.3 * k);
      }
    }
    for (const b of this.blasts) b.age += dt;
    this.blasts = this.blasts.filter((b) => b.age < BLAST_TIME);
  }

  draw(cam: Camera, time: number): void {
    const g = this.graphics;
    g.clear();
    const z = cam.zoom;
    for (const b of this.blasts) this.drawBlast(g, b, z);
    for (const trail of this.trails.values()) {
      const pts = trail.points;
      if (pts.length < 8) continue;
      for (let l = 0; l < LAYERS.length; l++) {
        const layer = LAYERS[l];
        for (let i = 4; i < pts.length; i += 4) {
          const w = pts[i + 3];
          if (w < 0) continue;
          const k = Math.max(0, 1 - (time - pts[i + 2]) / this.life);
          if (k <= 0) continue;
          const flicker = 0.82 + 0.18 * Math.sin(time * 18 + i * 0.47 + l * 1.7);
          g.moveTo(pts[i - 4], pts[i - 3])
            .lineTo(pts[i], pts[i + 1])
            .stroke({ width: w * layer.width * (0.45 + 0.55 * k) * flicker, color: layer.color, alpha: layer.alpha * k, cap: 'round' });
        }
      }
    }
  }

  private drawBlast(g: Graphics, b: Blast, zoom: number): void {
    const t = b.age / BLAST_TIME;
    const fade = 1 - t;
    const pts = b.points;
    if (pts.length < 6) return;
    // The inside burns: a bright flash that fades.
    this.polygon(g, pts, b.x, b.y, 1);
    g.fill({ color: FLAME_MID, alpha: 0.55 * fade * fade });
    this.polygon(g, pts, b.x, b.y, 0.65 * (1 - 0.4 * t));
    g.fill({ color: FLAME_CORE, alpha: 0.5 * fade * fade * fade });
    // The loop of flame bursts outward.
    this.polygon(g, pts, b.x, b.y, 1 + 0.4 * easeOut(t));
    g.stroke({ width: (3 + 9 * fade) / zoom, color: FLAME_OUTER, alpha: 0.9 * fade, join: 'round' });
    this.polygon(g, pts, b.x, b.y, 1 + 0.15 * easeOut(t));
    g.stroke({ width: (2 + 3 * fade) / zoom, color: 0xffffff, alpha: 0.7 * fade * fade, join: 'round' });
  }

  /** The loop scaled by `scale` around (cx, cy), as a closed path. */
  private polygon(g: Graphics, pts: readonly number[], cx: number, cy: number, scale: number): void {
    g.moveTo(cx + (pts[0] - cx) * scale, cy + (pts[1] - cy) * scale);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(cx + (pts[i] - cx) * scale, cy + (pts[i + 1] - cy) * scale);
    g.closePath();
  }
}
