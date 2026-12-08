// Generates the PWA icons and the icons and launch images of the native
// apps (ios/, android/; only when they exist) as PNG, without extra dependencies.
// Run: npm run icons
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'public', 'icons');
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

/** Art-space distance past which every pixel is plain background (no supersampling needed). */
const PLAIN_BG = 0.62;

/**
 * Renders the artwork into a width × height PNG. The art is centered;
 * `scale` is relative to the shorter side. `round`: transparent outside the
 * inscribed circle. `alpha` false writes RGB without an alpha channel (the
 * App Store refuses an icon with one).
 */
function render(width, height, scale, { round = false, alpha = true } = {}) {
  const ss = 4; // 4x4 supersampling
  const side = Math.min(width, height);
  const bpp = alpha ? 4 : 3;
  const stride = width * bpp + 1;
  const data = Buffer.alloc(height * stride);
  for (let py = 0; py < height; py++) {
    const row = py * stride;
    data[row] = 0; // filter: none
    for (let px = 0; px < width; px++) {
      const o = row + 1 + px * bpp;
      // Far from the art: plain background (large launch images stay fast).
      const ax = (px + 0.5 - width / 2) / side / scale;
      const ay = (py + 0.5 - height / 2) / side / scale;
      if (!round && Math.hypot(ax, ay) > PLAIN_BG) {
        data[o] = BG[0];
        data[o + 1] = BG[1];
        data[o + 2] = BG[2];
        if (alpha) data[o + 3] = 255;
        continue;
      }
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = 0.5 + (px + (sx + 0.5) / ss - width / 2) / side;
          const v = 0.5 + (py + (sy + 0.5) / ss - height / 2) / side;
          if (round && Math.hypot(u - 0.5, v - 0.5) > 0.5) continue;
          const c = sample(u, v, scale);
          r += c[0];
          g += c[1];
          b += c[2];
          covered++;
        }
      }
      const n = Math.max(1, covered);
      data[o] = Math.round(r / n);
      data[o + 1] = Math.round(g / n);
      data[o + 2] = Math.round(b / n);
      if (alpha) data[o + 3] = Math.round((covered / (ss * ss)) * 255);
    }
  }
  return encodePng(width, height, data, alpha);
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

function encodePng(width, height, raw, alpha) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = alpha ? 6 : 2; // RGBA or RGB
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

/** Writes one PNG, `path` relative to the repository root. */
function write(path, png) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, png);
  console.log(`wrote ${path}`);
}

// PWA.
write('public/icons/icon-192.png', render(192, 192, 1));
write('public/icons/icon-512.png', render(512, 512, 1));
write('public/icons/icon-maskable-512.png', render(512, 512, 0.78));
write('public/icons/apple-touch-icon.png', render(180, 180, 0.92));

// iOS: the App Store icon (no alpha channel) and the launch image (LaunchScreen.storyboard fills the screen with it).
const ios = 'ios/App/App/Assets.xcassets';
if (existsSync(join(root, ios))) {
  write(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`, render(1024, 1024, 0.92, { alpha: false }));
  const splash = render(2732, 2732, 0.2, { alpha: false });
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
    write(`${ios}/Splash.imageset/${name}`, splash);
  }
}

// Android: adaptive icon foreground (the art inside the 66/108 safe zone; its
// edges are plain background, the color of ic_launcher_background), the old
// square and round icons, and the launch images.
const res = 'android/app/src/main/res';
if (existsSync(join(root, res))) {
  const densities = [
    ['mdpi', 1],
    ['hdpi', 1.5],
    ['xhdpi', 2],
    ['xxhdpi', 3],
    ['xxxhdpi', 4],
  ];
  for (const [d, k] of densities) {
    write(`${res}/mipmap-${d}/ic_launcher_foreground.png`, render(108 * k, 108 * k, 0.6));
    write(`${res}/mipmap-${d}/ic_launcher.png`, render(48 * k, 48 * k, 0.92));
    write(`${res}/mipmap-${d}/ic_launcher_round.png`, render(48 * k, 48 * k, 0.92, { round: true }));
  }
  const splashSizes = [
    ['mdpi', 480, 320],
    ['hdpi', 800, 480],
    ['xhdpi', 1280, 720],
    ['xxhdpi', 1600, 960],
    ['xxxhdpi', 1920, 1280],
  ];
  for (const [d, w, h] of splashSizes) {
    write(`${res}/drawable-land-${d}/splash.png`, render(w, h, 0.45, { alpha: false }));
    write(`${res}/drawable-port-${d}/splash.png`, render(h, w, 0.45, { alpha: false }));
  }
  write(`${res}/drawable/splash.png`, render(480, 320, 0.45, { alpha: false }));
}
