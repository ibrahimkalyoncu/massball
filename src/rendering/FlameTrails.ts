import { Container, Graphics, MeshSimple, Texture } from 'pixi.js';
import type { Camera } from './Camera';
import type { Effects } from './Effects';
import { FLAME_CORE, FLAME_DEEP, FLAME_MID, FLAME_OUTER } from './Fire';

/** Seconds a point may be older than the one before it and still join it (else the trail starts again). */
const MAX_GAP = 0.25;
/** Seconds of the flash of a closed ring (the loop pulls in to its fireball). */
const BLAST_TIME = 0.45;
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

/** Pixels of the fade texture: alpha goes from 0 (left) to 1 (right). */
const FADE_SIZE = 64;

/** A white strip whose alpha is its u coordinate: a trail vertex with u = k has alpha k. */
function createFadeTexture(): Texture {
  const c = document.createElement('canvas');
  c.width = FADE_SIZE;
  c.height = 2;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, FADE_SIZE, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(255,255,255,1)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, FADE_SIZE, 2);
  }
  return Texture.from(c);
}

/**
 * One layer of all trails as one triangle mesh: two vertices per trail point,
 * the buffers reused from frame to frame (no new objects per frame). Unused
 * indices stay 0: they make empty triangles.
 */
class TrailMesh {
  readonly mesh: MeshSimple;
  private positions = new Float32Array(0);
  private uvs = new Float32Array(0);
  private indices = new Uint32Array(0);
  private usedIndices = 0;
  vertexCount = 0;
  indexCount = 0;

  constructor(texture: Texture, layer: Layer) {
    this.mesh = new MeshSimple({ texture, vertices: new Float32Array(8), uvs: new Float32Array(8), indices: new Uint32Array(6) });
    this.mesh.autoUpdate = false;
    this.mesh.tint = layer.color;
    // The strokes per segment overlapped about twice: the ribbon (no overlap) gets that alpha.
    this.mesh.alpha = 1 - (1 - layer.alpha) * (1 - layer.alpha);
    this.mesh.visible = false;
  }

  /** Room for `points` trail points: the buffers grow (never shrink). */
  begin(points: number): void {
    const vertices = points * 2;
    if (this.positions.length < vertices * 2) {
      const size = Math.max(256, vertices * 2, this.positions.length * 2);
      this.positions = new Float32Array(size);
      this.uvs = new Float32Array(size);
      this.indices = new Uint32Array(size * 3);
      this.usedIndices = 0;
      const geometry = this.mesh.geometry;
      geometry.positions = this.positions;
      geometry.uvs = this.uvs;
      geometry.indices = this.indices;
    }
    this.vertexCount = 0;
    this.indexCount = 0;
  }

  /** A trail point: the vertices at (x, y) ± (nx, ny) · half, with fade k. `join`: a quad links it to the point before. */
  add(x: number, y: number, nx: number, ny: number, half: number, k: number, join: boolean): void {
    const v = this.vertexCount;
    const p = this.positions;
    const u = this.uvs;
    const fade = (0.5 + k * (FADE_SIZE - 1)) / FADE_SIZE;
    p[v * 2] = x + nx * half;
    p[v * 2 + 1] = y + ny * half;
    p[v * 2 + 2] = x - nx * half;
    p[v * 2 + 3] = y - ny * half;
    u[v * 2] = fade;
    u[v * 2 + 1] = 0.5;
    u[v * 2 + 2] = fade;
    u[v * 2 + 3] = 0.5;
    if (join && v >= 2) {
      const i = this.indexCount;
      const idx = this.indices;
      idx[i] = v - 2;
      idx[i + 1] = v - 1;
      idx[i + 2] = v;
      idx[i + 3] = v - 1;
      idx[i + 4] = v + 1;
      idx[i + 5] = v;
      this.indexCount = i + 6;
    }
    this.vertexCount = v + 2;
  }

  end(): void {
    // Clear the indices of the last frame that this frame does not use.
    if (this.usedIndices > this.indexCount) this.indices.fill(0, this.indexCount, this.usedIndices);
    this.usedIndices = this.indexCount;
    this.mesh.visible = this.indexCount > 0;
    if (!this.mesh.visible) return;
    const geometry = this.mesh.geometry;
    geometry.getBuffer('aPosition').update();
    geometry.getBuffer('aUV').update();
    geometry.indexBuffer.update();
  }
}

/**
 * Fire mode: the flame trail behind each blazing player, and the flash of a
 * closed flame ring (its fireball: Fireballs). The trail is built from the
 * drawn positions, so it looks the same offline and online; the simulation
 * keeps its own trail (FlameRingSystem). Drawn under the bodies.
 */
export class FlameTrails {
  /** The flashes of closed rings (under), then the trail layers, deep red first. */
  readonly container = new Container();
  private readonly graphics = new Graphics();
  private readonly layers: TrailMesh[];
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
    const texture = createFadeTexture();
    this.layers = LAYERS.map((layer) => new TrailMesh(texture, layer));
    this.container.addChild(this.graphics, ...this.layers.map((l) => l.mesh));
  }

  clear(): void {
    this.trails.clear();
    this.blasts.length = 0;
    this.graphics.clear();
    for (const layer of this.layers) {
      layer.begin(0);
      layer.end();
    }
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

  /**
   * A flame ring closed: the trail of its player burns up, and the loop of
   * flame pulls in to the fireball that forms at (x, y) (drawn by Fireballs).
   */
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
    // Flames rush in from the whole loop: a spark covers about a fifth of its start speed in its life.
    for (let i = 0; i < points.length; i += 2) {
      const dx = x - points[i];
      const dy = y - points[i + 1];
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const speed = d * (2.2 + Math.random() * 1.6);
      const color = i % 4 === 0 ? FLAME_CORE : FLAME_OUTER;
      effects.spark(points[i], points[i + 1], (dx / d) * speed, (dy / d) * speed, 4 + Math.random() * 4, color, 0.35 + Math.random() * 0.2);
    }
    effects.burst(x, y, 12, 120 + radius, 5, SMOKE_COLOR, 0.7);
    effects.ring(x, y, radius * 1.6, radius, 0.35, FLAME_OUTER, 7, 0.9);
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
    // Each layer is one ribbon mesh: it narrows and fades with the age of
    // the point. (A stroke per segment with round caps made hundreds of
    // triangles per segment and megabytes of garbage per frame.)
    let points = 0;
    for (const trail of this.trails.values()) points += trail.points.length / 4;
    for (const layer of this.layers) layer.begin(points);
    for (const trail of this.trails.values()) {
      const pts = trail.points;
      if (pts.length < 8) continue;
      const n = pts.length;
      for (let i = 0; i < n; i += 4) {
        // A point with a negative width starts a new piece: it does not join the point before.
        const join = i > 0 && pts[i + 3] >= 0;
        const startsPiece = !join;
        const endsPiece = i + 4 >= n || pts[i + 7] < 0;
        // The direction of the trail here: from the point before to the point after (in the same piece).
        const ax = startsPiece ? pts[i] : pts[i - 4];
        const ay = startsPiece ? pts[i + 1] : pts[i - 3];
        const bx = endsPiece ? pts[i] : pts[i + 4];
        const by = endsPiece ? pts[i + 1] : pts[i + 5];
        let tx = bx - ax;
        let ty = by - ay;
        const len = Math.sqrt(tx * tx + ty * ty);
        if (len < 1e-6) {
          tx = 1;
          ty = 0;
        } else {
          tx /= len;
          ty /= len;
        }
        const k = Math.max(0, 1 - (time - pts[i + 2]) / this.life);
        const w = Math.abs(pts[i + 3]);
        for (let l = 0; l < LAYERS.length; l++) {
          const flicker = 0.82 + 0.18 * Math.sin(time * 18 + i * 0.47 + l * 1.7);
          const half = 0.5 * w * LAYERS[l].width * (0.45 + 0.55 * k) * flicker;
          this.layers[l].add(pts[i], pts[i + 1], -ty, tx, half, k, join);
        }
      }
    }
    for (const layer of this.layers) layer.end();
  }

  private drawBlast(g: Graphics, b: Blast, zoom: number): void {
    const t = b.age / BLAST_TIME;
    const fade = 1 - t;
    const pts = b.points;
    if (pts.length < 6) return;
    // The inside lights up: a flash that fades while the fireball grows.
    this.polygon(g, pts, b.x, b.y, 1);
    g.fill({ color: FLAME_MID, alpha: 0.45 * fade * fade });
    // The loop of flame pulls in to the fireball.
    this.polygon(g, pts, b.x, b.y, 1 - 0.25 * easeOut(t));
    g.stroke({ width: (3 + 9 * fade) / zoom, color: FLAME_OUTER, alpha: 0.9 * fade, join: 'round' });
    this.polygon(g, pts, b.x, b.y, 1 - 0.12 * easeOut(t));
    g.stroke({ width: (2 + 3 * fade) / zoom, color: 0xffffff, alpha: 0.7 * fade * fade, join: 'round' });
  }

  /** The loop scaled by `scale` around (cx, cy), as a closed path. */
  private polygon(g: Graphics, pts: readonly number[], cx: number, cy: number, scale: number): void {
    g.moveTo(cx + (pts[0] - cx) * scale, cy + (pts[1] - cy) * scale);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(cx + (pts[i] - cx) * scale, cy + (pts[i + 1] - cy) * scale);
    g.closePath();
  }
}
