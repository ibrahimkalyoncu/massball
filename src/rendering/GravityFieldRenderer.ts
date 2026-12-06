import { Graphics } from 'pixi.js';
import type { Camera } from './Camera';

export interface FieldRing {
  x: number;
  y: number;
  /** The gravity range from MassModel.gravityRange: the same value the physics uses. */
  range: number;
  color: number;
  alpha: number;
  /** Line width in screen pixels. */
  width: number;
}

/**
 * Thin, semi-transparent rings that show the real gravitational interaction
 * range of each player. The renderer decides the color and alpha (relevance).
 */
export class GravityFieldRenderer {
  readonly graphics = new Graphics();

  draw(cam: Camera, rings: readonly FieldRing[], count: number): void {
    const g = this.graphics;
    g.clear();
    for (let i = 0; i < count; i++) {
      const r = rings[i];
      if (r.alpha <= 0.005) continue;
      g.circle(r.x, r.y, r.range).stroke({ width: r.width / cam.zoom, color: r.color, alpha: r.alpha });
    }
  }
}
