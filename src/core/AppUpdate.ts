import { Capacitor } from '@capacitor/core';

/**
 * Forced update of the iOS app. When the App Store has a newer version than
 * the installed app, the update screen covers the game and sends the player
 * to the App Store (`ui/UpdateScreen`). The check runs when the app starts
 * and each time it comes back to the front. Without network, or without an
 * answer from Apple, the game runs as usual.
 *
 * The App Store lookup gives the version of the live release only: a build
 * in App Review or in TestFlight is never older than it, so the reviewers
 * and the testers are not stopped.
 */

export const BUNDLE_ID = 'com.ibrahimkalyoncu.massquishy';
/** The Apple ID of the app in App Store Connect. */
export const APP_STORE_ID = '6845115514';
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;
const LOOKUP_URL = `https://itunes.apple.com/lookup?bundleId=${BUNDLE_ID}`;
const LOOKUP_TIMEOUT_MS = 8000;

/** The live release in the App Store. */
export interface StoreRelease {
  version: string;
  /** The App Store page of the app. */
  url: string;
}

/** Compares dotted versions: below 0 when a < b, 0 when equal, above 0 when a > b ("1.10" > "1.9", "1.0" = "1"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return Math.sign(diff);
  }
  return 0;
}

/** The release in an iTunes lookup answer, or null when the app is not (yet) in the App Store. */
export function parseLookup(body: unknown): StoreRelease | null {
  if (!body || typeof body !== 'object') return null;
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results) || results.length === 0) return null;
  const app = results[0] as { bundleId?: unknown; version?: unknown; trackViewUrl?: unknown };
  if (app.bundleId !== BUNDLE_ID || typeof app.version !== 'string') return null;
  const url = typeof app.trackViewUrl === 'string' && app.trackViewUrl.startsWith('https://') ? app.trackViewUrl : APP_STORE_URL;
  return { version: app.version, url };
}

/** The release when it is newer than the installed version, else null. */
export function requiredUpdate(installed: string, release: StoreRelease | null): StoreRelease | null {
  return release && compareVersions(release.version, installed) > 0 ? release : null;
}

/** The live App Store release, or null (not released yet, no network, no answer). */
async function fetchRelease(): Promise<StoreRelease | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), LOOKUP_TIMEOUT_MS);
  try {
    // Apple lets the answer stay in caches for a day: the time parameter skips them.
    const res = await fetch(`${LOOKUP_URL}&t=${Date.now()}`, { cache: 'no-store', signal: abort.signal });
    return res.ok ? parseLookup(await res.json()) : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * iOS app only: checks the App Store now and each time the app comes back
 * to the front, and calls `onUpdate` with the release when it is newer than
 * the installed app.
 */
export function watchForAppUpdate(onUpdate: (release: StoreRelease) => void): void {
  if (Capacitor.getPlatform() !== 'ios') return;
  void import('@capacitor/app').then(async ({ App }) => {
    const { version } = await App.getInfo();
    const check = async (): Promise<void> => {
      const release = requiredUpdate(version, await fetchRelease());
      if (release) onUpdate(release);
    };
    void App.addListener('resume', () => void check());
    await check();
  });
}
