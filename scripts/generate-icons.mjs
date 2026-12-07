// Generates the PWA icons (PNG) without extra dependencies.
// Run: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const BG = [0x1c, 0x14, 0x40];
const BG_GLOW = [0x3a, 0x24, 0x80];
const OUTLINE = [0x23, 0x4a, 0x0c];
const SHADE = [0x5f, 0xb8, 0x27];
const BODY = [0x8e, 0xf0, 0x3c];
const WHITE = [0xff, 0xff, 0xff];
const PUPIL = [0x1a, 0x10, 0x30];
const PINK = [0xff, 0x6b, 0x9a];
const GOLD = [0xff, 0xd8, 0x4a];
const SPECKS = [
  [-0.36, -0.34, 0.012],
  [0.33, 0.3, 0.01],
  [-0.3, 0.33, 0.008],
  [0.38, -0.02, 0.008],
  [-0.4, 0.05, 0.01],
];

/** Color of one sample point (u, v in 0..1) of the icon artwork: a lime slime with a level badge. */
function sample(u, v, scale) {
  // Map to artwork space: a smaller `scale` keeps the art inside the maskable safe zone.
  const x = (u - 0.5) / scale;
  const y = (v - 0.5) / scale;
  const d = Math.hypot(x, y);
  let c = mix(BG_GLOW, BG, Math.min(1, d / 0.6));
  for (const [sx, sy, r] of SPECKS) if (Math.hypot(x - sx, y - sy) < r) c = mix(c, WHITE, 0.5);

  // Body: outline, darker lower band, lit part.
  const rx = 0.33;
  const ry = 0.29;
  const cy = 0.05;
  const q = Math.hypot(x / rx, (y - cy) / ry);
  if (q < 1) {
    c = OUTLINE;
    if (q < 0.91) c = SHADE;
    if (Math.hypot((x + 0.015) / (rx * 0.8), (y - cy + 0.03) / (ry * 0.78)) < 1) c = BODY;
    // Gloss.
    if (Math.hypot((x + 0.15) / 0.075, (y + 0.12) / 0.038) < 1) c = mix(c, WHITE, 0.6);
    if (Math.hypot(x + 0.05, y + 0.16) < 0.018) c = mix(c, WHITE, 0.8);
    // Blush.
    for (const s of [-1, 1]) {
      if (Math.hypot((x - s * 0.19) / 0.045, (y - 0.09) / 0.024) < 1) c = mix(c, PINK, 0.55);
    }
    // Eyes.
    for (const s of [-1, 1]) {
      const ex = s * 0.1;
      const ey = 0.02;
      const e = Math.hypot(x - ex, y - ey);
      if (e < 0.078) c = PUPIL;
      if (e < 0.066) c = WHITE;
      const px = ex + 0.012;
      const py = ey + 0.01;
      if (Math.hypot(x - px, y - py) < 0.038) c = PUPIL;
      if (Math.hypot(x - px + 0.013, y - py + 0.014) < 0.013) c = WHITE;
    }
    // Smile.
    const m = Math.hypot(x, y - 0.06);
    if (m > 0.04 && m < 0.054 && y > 0.085 && Math.abs(x) < 0.04) c = PUPIL;
  }

  // Level badge.
  const b = Math.hypot(x - 0.25, y + 0.19);
  if (b < 0.08) c = BG;
  if (b < 0.064) c = GOLD;
  if (Math.abs(x - 0.252) < 0.011 && Math.abs(y + 0.19) < 0.034) c = BG;
  if (x > 0.232 && x < 0.252 && y > -0.224 && y < -0.21) c = BG;
  return c;
}

function mix(a, b, t) {
  return [0, 1, 2].map((i) => Math.round(a[i] + (b[i] - a[i]) * t));
}

function render(size, scale) {
  const ss = 4; // 4x4 supersampling
  const data = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    const row = py * (size * 4 + 1);
    data[row] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const c = sample((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size, scale);
          r += c[0];
          g += c[1];
          b += c[2];
        }
      }
      const n = ss * ss;
      const o = row + 1 + px * 4;
      data[o] = Math.round(r / n);
      data[o + 1] = Math.round(g / n);
      data[o + 2] = Math.round(b / n);
      data[o + 3] = 255;
    }
  }
  return encodePng(size, size, data);
}

const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(body.length);
  const typeAndBody = Buffer.concat([Buffer.from(type, 'ascii'), body]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndBody));
  return Buffer.concat([len, typeAndBody, crc]);
}

function encodePng(width, height, raw) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const icons = [
  ['icon-192.png', 192, 1],
  ['icon-512.png', 512, 1],
  ['icon-maskable-512.png', 512, 0.78],
  ['apple-touch-icon.png', 180, 0.92],
];
for (const [name, size, scale] of icons) {
  writeFileSync(join(outDir, name), render(size, scale));
  console.log(`wrote public/icons/${name}`);
}
