/**
 * Small vector helpers. Hot loops in the physics code use plain numbers
 * (x, y fields) instead of these objects to avoid allocations.
 */
export interface Vector2 {
  x: number;
  y: number;
}

export function vec(x = 0, y = 0): Vector2 {
  return { x, y };
}

export function length(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

export function distanceSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

/** Writes the normalized vector into `out`. A zero vector stays zero. */
export function normalizeInto(out: Vector2, x: number, y: number): Vector2 {
  const len = Math.sqrt(x * x + y * y);
  if (len < 1e-9) {
    out.x = 0;
    out.y = 0;
  } else {
    out.x = x / len;
    out.y = y / len;
  }
  return out;
}

/** Clamps the vector (x, y) to `max` length and writes the result into `out`. */
export function clampLengthInto(out: Vector2, x: number, y: number, max: number): Vector2 {
  const lenSq = x * x + y * y;
  if (lenSq > max * max) {
    const s = max / Math.sqrt(lenSq);
    out.x = x * s;
    out.y = y * s;
  } else {
    out.x = x;
    out.y = y;
  }
  return out;
}

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Hermite smoothstep on t in [0, 1]. */
export function smoothstep01(t: number): number {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/** Frame-rate independent exponential smoothing factor. */
export function damp(sharpness: number, dt: number): number {
  return 1 - Math.exp(-sharpness * dt);
}
