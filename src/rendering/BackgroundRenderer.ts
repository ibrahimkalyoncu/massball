import { Graphics, Particle, ParticleContainer, TilingSprite, type Texture } from 'pixi.js';
import type { GameConfig } from '../core/GameConfig';
import type { Camera } from './Camera';
import { lerpColor } from './Colors';
import { createBackdropTexture, createDotTexture } from './Textures';

/** A mass that pulls the background dots out of place. */
export interface WarpSource {
  x: number;
  y: number;
  /** Gravity range (the warp fades to zero at this distance). */
  range: number;
  radius: number;
  /** Strength in world units (radius x multipliers). */
  strength: number;
}

const DOT_TEXTURE = 16;
const MAX_DOTS = 6000;
const WALL_COLOR = 0xff4de1;
const WARM_DOT = 0xffc2f0;

/**
 * The arena floor:
 * - a tiled backdrop in screen space that moves slower than the world
 *   (parallax), so the arena has depth;
 * - soft specks in world space, on a lattice with a fixed random offset per
 *   point (so it does not look like a grid). Gravity pulls the specks toward
 *   heavy masses, and displaced specks glow, so the gravity wells are visible;
 * - the arena wall and a darker area outside it.
 */
export class BackgroundRenderer {
  readonly backdrop: TilingSprite;
  readonly dots: ParticleContainer;
  readonly frame = new Graphics();
  private readonly dotTexture: Texture;
  private readonly pool: Particle[] = [];
  private readonly active: WarpSource[] = [];

  constructor(private readonly cfg: GameConfig) {
    this.backdrop = new TilingSprite({ texture: createBackdropTexture(cfg.render.background), width: 1, height: 1 });
    this.dotTexture = createDotTexture(DOT_TEXTURE);
    this.dots = new ParticleContainer({
      texture: this.dotTexture,
      dynamicProperties: { position: true, vertex: true, color: true },
    });
  }

  resize(width: number, height: number): void {
    this.backdrop.width = width;
    this.backdrop.height = height;
  }

  draw(cam: Camera, sources: readonly WarpSource[]): void {
    const cfg = this.cfg;
    const W = cfg.world.width;
    const H = cfg.world.height;

    const parallax = 0.55;
    this.backdrop.tileScale.set(Math.pow(cam.zoom, 0.6));
    this.backdrop.tilePosition.set(cam.viewWidth / 2 - cam.x * cam.zoom * parallax, cam.viewHeight / 2 - cam.y * cam.zoom * parallax);

    const L = cam.left;
    const R = cam.right;
    const T = cam.top;
    const B = cam.bottom;

    // Outside the arena: darker. The wall glows.
    const g = this.frame;
    g.clear();
    if (L < 0) g.rect(L, T, -L, B - T);
    if (R > W) g.rect(W, T, R - W, B - T);
    if (T < 0) g.rect(Math.max(L, 0), T, Math.min(R, W) - Math.max(L, 0), -T);
    if (B > H) g.rect(Math.max(L, 0), H, Math.min(R, W) - Math.max(L, 0), B - H);
    const wallVisible = L < 0 || R > W || T < 0 || B > H;
    if (wallVisible) {
      g.fill({ color: 0x07031a, alpha: 0.6 });
      g.rect(0, 0, W, H).stroke({ width: 16 / cam.zoom, color: WALL_COLOR, alpha: 0.14 });
      g.rect(0, 0, W, H).stroke({ width: 6 / cam.zoom, color: WALL_COLOR, alpha: 0.35 });
      g.rect(0, 0, W, H).stroke({ width: 2 / cam.zoom, color: 0xffb3f5, alpha: 0.9 });
    }

    // Dot lattice.
    const children = this.dots.particleChildren;
    children.length = 0;
    let spacing = cfg.render.dotSpacing;
    while (spacing * cam.zoom < 26) spacing *= 2;
    const left = Math.max(0, L);
    const right = Math.min(W, R);
    const top = Math.max(0, T);
    const bottom = Math.min(H, B);
    if (right <= left || bottom <= top) {
      this.dots.update();
      return;
    }
    const warp = cfg.render.fieldWarp;
    const scale = 1.7 / cam.zoom / (DOT_TEXTURE / 2);
    const glowRange = spacing * 0.35;
    const base = cfg.render.dotColor;
    const jitter = cfg.render.dotSpacing * 0.42;
    const unit = cfg.render.dotSpacing;
    let used = 0;
    for (let lx = Math.ceil(left / spacing) * spacing; lx <= right && used < MAX_DOTS; lx += spacing) {
      const n = warp ? this.collect(sources, lx) : 0;
      const ix = Math.round(lx / unit);
      for (let ly = Math.ceil(top / spacing) * spacing; ly <= bottom && used < MAX_DOTS; ly += spacing) {
        // The offset depends only on the lattice point, so the specks stay
        // in place when the camera moves or zooms.
        const h = hash(ix, Math.round(ly / unit));
        const x = lx + ((h & 0xffff) / 0xffff - 0.5) * 2 * jitter;
        const y = ly + ((h >>> 16) / 0xffff - 0.5) * 2 * jitter;
        const size = 0.7 + ((h >>> 8) & 0xff) / 255 * 0.6;
        let ox = 0;
        let oy = 0;
        for (let k = 0; k < n; k++) {
          const s = this.active[k];
          const dx = s.x - x;
          const dy = s.y - y;
          const d2 = dx * dx + dy * dy;
          if (d2 >= s.range * s.range || d2 < 1e-6) continue;
          const d = Math.sqrt(d2);
          const u = 1 - d / s.range;
          const fade = u * u * (3 - 2 * u);
          let w = (s.strength * fade * s.range) / (d + s.radius * 2);
          const maxW = d * 0.45;
          if (w > maxW) w = maxW;
          ox += (dx / d) * w;
          oy += (dy / d) * w;
        }
        let p = this.pool[used];
        if (!p) {
          p = new Particle({ texture: this.dotTexture, anchorX: 0.5, anchorY: 0.5 });
          this.pool[used] = p;
        }
        used++;
        p.x = x + ox;
        p.y = y + oy;
        const glow = Math.min(1, Math.sqrt(ox * ox + oy * oy) / glowRange);
        const s = scale * size * (1 + glow * 0.8);
        p.scaleX = s;
        p.scaleY = s;
        p.alpha = 0.13 + 0.6 * glow;
        p.tint = glow > 0.02 ? lerpColor(base, WARM_DOT, glow) : base;
        children.push(p);
      }
    }
    this.dots.update();
  }

  /** Sources whose range reaches the column at `x`. */
  private collect(sources: readonly WarpSource[], x: number): number {
    this.active.length = 0;
    for (const s of sources) {
      if (Math.abs(x - s.x) < s.range) this.active.push(s);
    }
    return this.active.length;
  }
}

/** Integer hash of a lattice point (32 bits). */
function hash(x: number, y: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
