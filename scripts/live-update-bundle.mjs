// Live updates of the iOS app (src/core/LiveUpdate.ts): zips the web part of
// the iOS app and writes the manifest that the app reads. The deploy
// (.github/workflows/deploy.yml) runs it after `npm run build` and
// `npx cap copy ios`, so the zip holds exactly the files that the app
// carries (ios/App/App/public).
// Run: node scripts/live-update-bundle.mjs [output folder, default dist/app]
//
// Output: manifest.json { version, url, minNative, sha256 } and bundle-<version>.zip.
// - version: version.json of the build (vite.config.ts), "<UTC commit time>-<short hash>";
// - url: the zip, relative to the manifest;
// - minNative: NATIVE_LEVEL of capacitor.config.ts, from the native config that `cap copy` wrote;
// - sha256: of the zip (the updater plugin checks the download with it).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'ios', 'App', 'App');
const publicDir = join(appDir, 'public');
const outDir = resolve(root, process.argv[2] ?? join('dist', 'app'));

function fail(message) {
  console.error(`live-update-bundle: ${message}`);
  process.exit(1);
}

if (!existsSync(join(publicDir, 'index.html'))) fail(`${publicDir} has no index.html: run "npm run build" and "npx cap copy ios" first`);

const { version } = JSON.parse(readFileSync(join(publicDir, 'version.json'), 'utf8'));
if (typeof version !== 'string' || !/^\d{14}-[0-9a-f]{4,40}$/.test(version)) {
  fail(`version.json has no published version ("${version}"): the build needs git (vite.config.ts)`);
}

const nativeConfig = JSON.parse(readFileSync(join(appDir, 'capacitor.config.json'), 'utf8'));
const level = String(nativeConfig.plugins?.CapacitorUpdater?.version ?? '');
if (!/^\d+$/.test(level)) fail(`capacitor.config.json has no native level in plugins.CapacitorUpdater.version ("${level}")`);
const minNative = Number(level);

/** All files under `dir`, as sorted paths with "/". */
function listFiles(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const full = join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(relative(dir, full).replace(/\\/g, '/'));
    }
  };
  walk(dir);
  return files.sort();
}

/**
 * A zip of the files (deflate, or stored when that is not smaller). The
 * same files give the same bytes: fixed dates (1980-01-01), sorted names.
 */
function zip(dir, names) {
  const DOS_DATE = (0 << 9) | (1 << 5) | 1;
  const UNIX_FILE = 0o100644 * 0x10000;
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const name of names) {
    const data = readFileSync(join(dir, name));
    const deflated = deflateRawSync(data, { level: 9 });
    const stored = data.length === 0 || deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = crc32(data);
    const path = Buffer.from(name, 'utf8');

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed: 2.0
    local.writeUInt16LE(0x0800, 6); // names in UTF-8
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, path, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4); // made by: UNIX, 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(path.length, 28);
    central.writeUInt32LE(UNIX_FILE, 38); // a regular file, rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, path);

    offset += local.length + path.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(names.length, 8);
  end.writeUInt16LE(names.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const files = listFiles(publicDir);
const archive = zip(publicDir, files);
const zipName = `bundle-${version}.zip`;
const manifest = { version, url: zipName, minNative, sha256: createHash('sha256').update(archive).digest('hex') };

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, zipName), archive);
writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`live-update-bundle: ${files.length} files, ${(archive.length / 1024).toFixed(0)} KB -> ${relative(root, outDir)}/${zipName}`);
console.log(JSON.stringify(manifest));
