import { Texture } from 'pixi.js';
import { Random } from '../core/Random';
import { toCss } from './Colors';

function canvas(size: number): { c: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return { c, ctx: c.getContext('2d') };
}

/** A white disc that fades to transparent at the edge (glow and shadow under the bodies). */
export function createSoftDiscTexture(size: number, innerStop = 0.5, innerAlpha = 0.9): Texture {
  const { c, ctx } = canvas(size);
  if (ctx) {
    const h = size / 2;
    const grad = ctx.createRadialGradient(h, h, 0, h, h, h);
    grad.addColorStop(0, `rgba(255,255,255,${innerAlpha})`);
    grad.addColorStop(innerStop, `rgba(255,255,255,${innerAlpha * 0.85})`);
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(c);
}

/** Radius (texture pixels) of the body part of the food texture. */
export const FOOD_BODY_RADIUS = 42;
export const FOOD_TEXTURE_SIZE = 128;

/**
 * Food: a glossy ball with a soft halo, in gray so that the particle tint
 * gives the color. The brightest part (the highlight) shows the tint color
 * itself; the rest is darker.
 */
export function createFoodTexture(): Texture {
  const S = FOOD_TEXTURE_SIZE;
  const { c, ctx } = canvas(S);
  if (ctx) {
    const h = S / 2;
    const r = FOOD_BODY_RADIUS;
    const halo = ctx.createRadialGradient(h, h, r * 0.9, h, h, h);
    halo.addColorStop(0, 'rgba(255,255,255,0.38)');
    halo.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, S, S);

    const body = ctx.createRadialGradient(h - r * 0.3, h - r * 0.35, r * 0.1, h, h, r);
    body.addColorStop(0, 'rgb(235,235,235)');
    body.addColorStop(0.7, 'rgb(200,200,200)');
    body.addColorStop(1, 'rgb(150,150,150)');
    ctx.fillStyle = body;
    ctx.beginPath();
    ctx.arc(h, h, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgb(110,110,110)';
    ctx.stroke();

    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.beginPath();
    ctx.ellipse(h - r * 0.35, h - r * 0.42, r * 0.3, r * 0.17, -0.6, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(c);
}

/** Size (texture pixels) of the wet sheen tile. A power of two, so it can repeat. */
export const SHEEN_SIZE = 256;

/**
 * A tileable wet surface: small white glints and soft dark dents on a
 * transparent ground. It is a lit height field made of smooth waves and
 * bumps that wrap around the tile. The bodies show it over their color, so
 * they look wet.
 */
export function createSheenTexture(): Texture {
  const S = SHEEN_SIZE;
  const { c, ctx } = canvas(S);
  if (ctx) {
    const rng = new Random(11);
    const tau = Math.PI * 2;
    // Waves: integer frequencies, so they wrap around the tile.
    const waves: number[] = [];
    while (waves.length < 40) {
      const kx = Math.round(rng.range(-6.49, 6.49));
      const ky = Math.round(rng.range(-6.49, 6.49));
      const k = Math.hypot(kx, ky);
      if (k < 2 || k > 6) continue;
      const amp = rng.range(0.3, 0.7) / k;
      waves.push(kx, ky, amp, rng.range(0, tau));
    }
    const blobs: number[] = [];
    for (let i = 0; i < 14; i++) blobs.push(rng.range(0, S), rng.range(0, S), rng.range(10, 22), rng.range(0.6, 1.2));

    // Light from the top left; the eye looks straight down.
    let lx = -0.5;
    let ly = -0.65;
    let lz = 0.58;
    const ll = Math.hypot(lx, ly, lz);
    lx /= ll;
    ly /= ll;
    lz /= ll;
    const hl = Math.hypot(lx, ly, lz + 1);
    const hx = lx / hl;
    const hy = ly / hl;
    const hz = (lz + 1) / hl;
    const strength = 7;

    const img = ctx.createImageData(S, S);
    const data = img.data;
    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const x = px + 0.5;
        const y = py + 0.5;
        let gx = 0;
        let gy = 0;
        for (let w = 0; w < waves.length; w += 4) {
          const kx = waves[w];
          const ky = waves[w + 1];
          const f = Math.cos((tau * (kx * x + ky * y)) / S + waves[w + 3]) * waves[w + 2] * (tau / S);
          gx += f * kx;
          gy += f * ky;
        }
        for (let b = 0; b < blobs.length; b += 4) {
          const r = blobs[b + 2];
          const dx = ((x - blobs[b] + S * 1.5) % S) - S / 2;
          const dy = ((y - blobs[b + 1] + S * 1.5) % S) - S / 2;
          const q = (dx * dx + dy * dy) / (r * r);
          if (q > 9) continue;
          const e = (Math.exp(-q) * blobs[b + 3] * -2) / (r * r);
          gx += dx * e;
          gy += dy * e;
        }
        let nx = -gx * strength;
        let ny = -gy * strength;
        const nl = Math.hypot(nx, ny, 1);
        nx /= nl;
        ny /= nl;
        const nz = 1 / nl;
        const spec = Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), 110);
        const diff = nx * lx + ny * ly + nz * lz;
        const o = (py * S + px) * 4;
        if (spec > 0.12) {
          data[o] = 255;
          data[o + 1] = 255;
          data[o + 2] = 255;
          data[o + 3] = Math.round(Math.min(1, spec * 1.4) * 255);
        } else {
          data[o] = 20;
          data[o + 1] = 6;
          data[o + 2] = 40;
          data[o + 3] = Math.round(Math.max(0, Math.min(0.16, (0.62 - diff) * 0.45)) * 255);
        }
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const texture = Texture.from(c);
  texture.source.addressMode = 'repeat';
  return texture;
}

/** A small soft dot for the background lattice. */
export function createDotTexture(size = 16): Texture {
  const { c, ctx } = canvas(size);
  if (ctx) {
    const h = size / 2;
    const grad = ctx.createRadialGradient(h, h, 0, h, h, h);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.9)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return Texture.from(c);
}

/**
 * The tiled backdrop: soft colored clouds, a few bubbles and specks on the
 * base color. Shapes near an edge are drawn again on the other side, so the
 * tile repeats without seams.
 */
export function createBackdropTexture(base: number): Texture {
  const S = 512;
  const { c, ctx } = canvas(S);
  if (ctx) {
    const rng = new Random(7);
    ctx.fillStyle = toCss(base);
    ctx.fillRect(0, 0, S, S);
    const wrapped = (r: number, x: number, y: number, draw: (x: number, y: number) => void): void => {
      for (let ox = -S; ox <= S; ox += S) {
        for (let oy = -S; oy <= S; oy += S) {
          const px = x + ox;
          const py = y + oy;
          if (px + r < 0 || px - r > S || py + r < 0 || py - r > S) continue;
          draw(px, py);
        }
      }
    };
    const clouds = ['rgba(130,70,220,0.28)', 'rgba(60,100,230,0.22)', 'rgba(230,70,180,0.16)', 'rgba(40,170,210,0.14)'];
    for (let i = 0; i < 10; i++) {
      const x = rng.range(0, S);
      const y = rng.range(0, S);
      const r = rng.range(70, 170);
      const color = clouds[i % clouds.length];
      wrapped(r, x, y, (px, py) => {
        const grad = ctx.createRadialGradient(px, py, 0, px, py, r);
        grad.addColorStop(0, color);
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(px - r, py - r, r * 2, r * 2);
      });
    }
    for (let i = 0; i < 22; i++) {
      const x = rng.range(0, S);
      const y = rng.range(0, S);
      const r = rng.range(3, 13);
      wrapped(r + 2, x, y, (px, py) => {
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,255,255,0.16)';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.65, Math.PI * 1.1, Math.PI * 1.45);
        ctx.stroke();
      });
    }
    for (let i = 0; i < 60; i++) {
      const x = rng.range(0, S);
      const y = rng.range(0, S);
      const r = rng.range(0.6, 1.7);
      const a = rng.range(0.05, 0.18);
      wrapped(r, x, y, (px, py) => {
        ctx.fillStyle = `rgba(255,255,255,${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }
  return Texture.from(c);
}
