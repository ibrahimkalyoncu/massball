import { COLOR_PROGRESSION, type GameConfig } from '../core/GameConfig';
import { compressionProgress } from '../physics/MassModel';

export function lerpColor(a: number, b: number, t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  const ar = (a >> 16) & 0xff;
  const ag = (a >> 8) & 0xff;
  const ab = a & 0xff;
  const br = (b >> 16) & 0xff;
  const bg = (b >> 8) & 0xff;
  const bb = b & 0xff;
  const r = Math.round(ar + (br - ar) * c);
  const g = Math.round(ag + (bg - ag) * c);
  const bl = Math.round(ab + (bb - ab) * c);
  return (r << 16) | (g << 8) | bl;
}

export function darken(color: number, amount: number): number {
  return lerpColor(color, 0x000000, amount);
}

export function lighten(color: number, amount: number): number {
  return lerpColor(color, 0xffffff, amount);
}

/** Relative luminance, 0..1. */
export function luminance(color: number): number {
  const r = ((color >> 16) & 0xff) / 255;
  const g = ((color >> 8) & 0xff) / 255;
  const b = (color & 0xff) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Player color: the palette entry of the current compression level, moving
 * smoothly toward the next entry as the mass approaches the next threshold.
 */
export function playerColor(mass: number, level: number, cfg: GameConfig): number {
  const last = COLOR_PROGRESSION.length - 1;
  if (level >= last) return COLOR_PROGRESSION[last];
  const t = compressionProgress(mass, level, cfg);
  return lerpColor(COLOR_PROGRESSION[level], COLOR_PROGRESSION[level + 1], t);
}

export function toCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
