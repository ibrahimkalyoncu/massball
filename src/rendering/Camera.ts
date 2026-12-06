import type { GameConfig } from '../core/GameConfig';
import { damp } from '../physics/Vector2';

/**
 * Smooth follow camera. `zoom` is screen pixels (CSS) per world unit.
 * The visible half-height grows with the mass, so the view zooms out as the
 * player grows.
 */
export class Camera {
  x = 0;
  y = 0;
  zoom = 1;
  viewWidth = 1;
  viewHeight = 1;
  private halfHeight: number;
  private initialized = false;

  constructor(private readonly cfg: GameConfig) {
    this.halfHeight = cfg.camera.baseHalfHeight;
  }

  /** Visible half-height (world units) the camera wants for a player of this mass. */
  halfHeightForMass(mass: number): number {
    const c = this.cfg.camera;
    return c.baseHalfHeight * Math.pow(Math.max(mass, 1) / this.cfg.mass.initial, c.massExponent);
  }

  resize(width: number, height: number): void {
    this.viewWidth = Math.max(1, width);
    this.viewHeight = Math.max(1, height);
  }

  update(dt: number, targetX: number, targetY: number, targetHalfHeight: number, snap = false): void {
    if (!this.initialized || snap) {
      this.x = targetX;
      this.y = targetY;
      this.halfHeight = targetHalfHeight;
      this.initialized = true;
    } else {
      const f = damp(this.cfg.camera.followSharpness, dt);
      this.x += (targetX - this.x) * f;
      this.y += (targetY - this.y) * f;
      const z = damp(this.cfg.camera.zoomSharpness, dt);
      this.halfHeight += (targetHalfHeight - this.halfHeight) * z;
    }
    // Use the short side, so portrait/landscape and phone/desktop all show a
    // similar amount of the arena around the player.
    const shortSide = Math.min(this.viewWidth, this.viewHeight);
    this.zoom = shortSide / 2 / this.halfHeight;
  }

  worldToScreenX(x: number): number {
    return (x - this.x) * this.zoom + this.viewWidth / 2;
  }

  worldToScreenY(y: number): number {
    return (y - this.y) * this.zoom + this.viewHeight / 2;
  }

  get left(): number {
    return this.x - this.viewWidth / 2 / this.zoom;
  }

  get right(): number {
    return this.x + this.viewWidth / 2 / this.zoom;
  }

  get top(): number {
    return this.y - this.viewHeight / 2 / this.zoom;
  }

  get bottom(): number {
    return this.y + this.viewHeight / 2 / this.zoom;
  }

  /** True if a circle intersects the view (with a margin in world units). */
  circleVisible(x: number, y: number, r: number, margin = 0): boolean {
    const m = r + margin;
    return x + m >= this.left && x - m <= this.right && y + m >= this.top && y - m <= this.bottom;
  }
}
