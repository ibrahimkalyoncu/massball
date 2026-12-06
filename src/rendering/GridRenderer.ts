import { Graphics } from 'pixi.js';
import type { GameConfig } from '../core/GameConfig';
import type { Camera } from './Camera';

/** A mass that bends the background grid. */
export interface WarpSource {
  x: number;
  y: number;
  /** Gravity range (the warp fades to zero at this distance). */
  range: number;
  radius: number;
  /** Strength in world units (radius x multipliers). */
  strength: number;
}

/**
 * The background grid. Lines bend toward heavy masses like a rubber sheet,
 * which shows the gravity fields without extra clutter. Only the visible part
 * is drawn, and the spacing doubles when the camera zooms out.
 */
export class GridRenderer {
  readonly graphics = new Graphics();
  private readonly active: WarpSource[] = [];

  constructor(private readonly cfg: GameConfig) {}

  draw(cam: Camera, sources: readonly WarpSource[]): void {
    const g = this.graphics;
    const cfg = this.cfg;
    const W = cfg.world.width;
    const H = cfg.world.height;
    g.clear();

    // Outside the arena: a slightly darker area.
    const outside = 0xe9ecf0;
    const L = cam.left;
    const R = cam.right;
    const T = cam.top;
    const B = cam.bottom;
    if (L < 0) g.rect(L, T, -L, B - T);
    if (R > W) g.rect(W, T, R - W, B - T);
    if (T < 0) g.rect(Math.max(L, 0), T, Math.min(R, W) - Math.max(L, 0), -T);
    if (B > H) g.rect(Math.max(L, 0), H, Math.min(R, W) - Math.max(L, 0), B - H);
    if (L < 0 || R > W || T < 0 || B > H) g.fill({ color: outside });

    let spacing = cfg.render.gridSpacing;
    while (spacing * cam.zoom < 18) spacing *= 2;
    const left = Math.max(0, L);
    const right = Math.min(W, R);
    const top = Math.max(0, T);
    const bottom = Math.min(H, B);
    if (right <= left || bottom <= top) return;
    const seg = Math.max(spacing / 4, 14 / cam.zoom);
    const warp = cfg.render.gridWarp;

    // Vertical lines.
    for (let x = Math.ceil(left / spacing) * spacing; x <= right; x += spacing) {
      const n = warp ? this.collect(sources, x, true) : 0;
      if (n === 0) {
        g.moveTo(x, top).lineTo(x, bottom);
        continue;
      }
      let first = true;
      for (let y = top; ; y += seg) {
        const yy = Math.min(y, bottom);
        this.addPoint(g, x, yy, n, first);
        first = false;
        if (yy >= bottom) break;
      }
    }
    // Horizontal lines.
    for (let y = Math.ceil(top / spacing) * spacing; y <= bottom; y += spacing) {
      const n = warp ? this.collect(sources, y, false) : 0;
      if (n === 0) {
        g.moveTo(left, y).lineTo(right, y);
        continue;
      }
      let first = true;
      for (let x = left; ; x += seg) {
        const xx = Math.min(x, right);
        this.addPoint(g, xx, y, n, first);
        first = false;
        if (xx >= right) break;
      }
    }
    g.stroke({ width: 1 / cam.zoom, color: cfg.render.gridColor });

    // Arena border.
    g.rect(0, 0, W, H).stroke({ width: 2 / cam.zoom, color: 0xc9d0d8 });
  }

  /** Sources whose range reaches the line at `coord`. */
  private collect(sources: readonly WarpSource[], coord: number, vertical: boolean): number {
    this.active.length = 0;
    for (const s of sources) {
      const c = vertical ? s.x : s.y;
      if (Math.abs(coord - c) < s.range) this.active.push(s);
    }
    return this.active.length;
  }

  private addPoint(g: Graphics, x: number, y: number, n: number, first: boolean): void {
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
    if (first) g.moveTo(x + ox, y + oy);
    else g.lineTo(x + ox, y + oy);
  }
}
