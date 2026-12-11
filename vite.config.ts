import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

/**
 * Writes dist/sw.js after the build. The service worker gets the exact list
 * of built files (hashed names) to precache and a version derived from their
 * content, so a new deploy replaces the old cache.
 */
function serviceWorkerPlugin(): Plugin {
  let outDir = 'dist';
  let root = process.cwd();
  return {
    name: 'massquishy-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string): void => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(full);
        }
      };
      walk(outDir);
      const hash = createHash('sha256');
      const urls: string[] = [];
      for (const file of files.sort()) {
        const rel = relative(outDir, file).replace(/\\/g, '/');
        if (rel === 'sw.js' || rel.endsWith('.map')) continue;
        urls.push(rel === 'index.html' ? './' : `./${rel}`);
        hash.update(rel);
        hash.update(readFileSync(file));
      }
      const version = hash.digest('hex').slice(0, 12);
      const template = readFileSync(resolve(root, 'src/pwa/sw.template.js'), 'utf8');
      const sw = template
        .replace('__CACHE_VERSION__', version)
        .replace('__PRECACHE_URLS__', JSON.stringify(urls, null, 2));
      writeFileSync(join(outDir, 'sw.js'), sw);
    },
  };
}

/**
 * The version of this web build, for live updates of the native apps
 * (src/core/LiveUpdate.ts): the UTC time of the last commit and its short
 * hash, for example "20261211153012-abc1234". The time makes newer builds
 * compare higher. BUNDLE_VERSION in the environment overrides it.
 */
function bundleVersion(): string {
  if (process.env.BUNDLE_VERSION) return process.env.BUNDLE_VERSION;
  try {
    const [time, hash] = execFileSync('git', ['log', '-1', '--format=%ct %h'], { encoding: 'utf8' }).trim().split(' ');
    const stamp = new Date(Number(time) * 1000).toISOString().replace(/\D/g, '').slice(0, 14);
    return `${stamp}-${hash}`;
  } catch {
    // No git: a version that every published bundle is newer than.
    return '0-local';
  }
}

/** Writes version.json ({ "version" }) into the build: the deploy reads it for the live update manifest. */
function bundleVersionPlugin(version: string): Plugin {
  return {
    name: 'massquishy-bundle-version',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ version })}\n` });
    },
  };
}

const BUNDLE_VERSION = bundleVersion();

export default defineConfig({
  // Relative base: the build works at a domain root and in a sub-folder.
  base: './',
  define: {
    __BUNDLE_VERSION__: JSON.stringify(BUNDLE_VERSION),
  },
  plugins: [bundleVersionPlugin(BUNDLE_VERSION), serviceWorkerPlugin()],
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    host: true,
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
