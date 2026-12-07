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

/** Hue 0..1, saturation 0..1, lightness 0..1 to 0xRRGGBB. */
export function hsl(h: number, s: number, l: number): number {
  const hh = ((h % 1) + 1) % 1;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number): number => {
    const k = (n + hh * 12) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}

/**
 * Compression level colors: the level badge on the body, the glow around it
 * and the HUD. From level 7 on, the glow cycles through all colors.
 */
export const LEVEL_COLORS: readonly number[] = [
  0xe6e9f5, // 0 silver
  0x46e8ff, // 1 cyan
  0x6dff7a, // 2 green
  0xffd84a, // 3 gold
  0xff9a3c, // 4 orange
  0xff4d6d, // 5 red
  0xc46bff, // 6 violet
];

export function levelColor(level: number, time = 0): number {
  if (level < LEVEL_COLORS.length) return LEVEL_COLORS[Math.max(0, level)];
  return hsl(time * 0.25 + level * 0.13, 1, 0.65);
}

/** Text color that is readable on `background`. */
export function textOn(background: number): number {
  return luminance(background) > 0.6 ? 0x1c1440 : 0xffffff;
}

export function toCss(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}
