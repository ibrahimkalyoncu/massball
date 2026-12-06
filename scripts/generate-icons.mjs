// Generates the PWA icons (PNG) without extra dependencies.
// Run: npm run icons
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
mkdirSync(outDir, { recursive: true });

const BG = [0xf6, 0xf7, 0xf9];
const GRID = [0xe2, 0xe6, 0xeb];
const RING = [0x64, 0x74, 0x8b];
const BLUE = [0x39, 0x7d, 0xe0];
const LIGHT = [0x83, 0xc9, 0xf4];

/** Color of one sample point (u, v in 0..1) of the icon artwork. */
function sample(u, v, scale) {
  // Map to artwork space: a smaller `scale` keeps the art inside the maskable safe zone.
  const x = (u - 0.5) / scale;
  const y = (v - 0.5) / scale;
  let c = BG;
  // Grid with a slight bend toward the center (the gravity well).
  const d = Math.hypot(x, y);
  const pull = d > 0.001 ? (0.06 * Math.max(0, 1 - d / 0.5)) / Math.max(d, 0.08) : 0;
  const gx = x + (x / Math.max(d, 1e-6)) * -pull * d;
  const gy = y + (y / Math.max(d, 1e-6)) * -pull * d;
  const cell = 0.125;
  const fx = Math.abs(((gx + 10) % cell) - cell / 2);
  const fy = Math.abs(((gy + 10) % cell) - cell / 2);
  if (cell / 2 - fx < 0.006 || cell / 2 - fy < 0.006) c = GRID;
  // Gravity ring.
  if (Math.abs(d - 0.36) < 0.009) c = mix(c, RING, 0.45);
  // Satellite droplet.
  if (Math.hypot(x - 0.27, y + 0.2) < 0.045) c = LIGHT;
  // Main body: a slightly stretched droplet.
  const bx = x + 0.01;
  const by = y;
  const angle = -0.6;
  const rx = bx * Math.cos(angle) - by * Math.sin(angle);
  const ry = bx * Math.sin(angle) + by * Math.cos(angle);
  if ((rx / 0.215) ** 2 + (ry / 0.19) ** 2 < 1) c = BLUE;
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
