import { Capacitor } from '@capacitor/core';
import type { BundleInfo, CapacitorUpdaterPlugin } from '@capgo/capacitor-updater';
import { hideUpdating, showUpdating } from '../ui/UpdateScreen';

/**
 * Live updates of the web part in the iOS app, without a new App Store
 * build. The app carries its own web build (it works offline and passes App
 * Review). Each deploy to GitHub Pages also publishes the web build of the
 * app as a zip and a small manifest (`app/manifest.json`, written by
 * scripts/live-update-manifest.mjs). The app reads the manifest (a GET of a
 * static file, no personal data) and, when it lists a newer bundle that its
 * native part can run, downloads the zip and switches to it through the
 * updater plugin (@capgo/capacitor-updater, self-hosted, manual mode).
 *
 * When the app checks:
 * - at a cold start, before the start screen (5 s at most for the manifest);
 * - at the natural breaks of the game (death screen, end of a match), at
 *   most every 5 minutes;
 * - when it comes back after a long time in the background;
 * - when the server closes the connection for an old protocol version.
 *
 * When the app switches: at a cold start when the download takes 10 s or
 * less; else at a safe moment: the player goes to a new life or to the start
 * screen, or the app goes to the background on the start or death screen.
 * Never during a life, the tutorial, or while the player types. The switch
 * shows "Updating…" and reloads the page into the start screen of the new
 * bundle.
 *
 * A new bundle must start the game within 10 s (`confirmStart`), else the
 * plugin goes back to the bundle before it. That version is then never
 * downloaded again on this device.
 */

declare const __BUNDLE_VERSION__: string | undefined;

/** The version of this web build (vite.config.ts): "<UTC commit time>-<short hash>". */
export const BUNDLE_VERSION: string = typeof __BUNDLE_VERSION__ === 'string' ? __BUNDLE_VERSION__ : '0-local';

export const MANIFEST_URL = 'https://ibrahimkalyoncu.github.io/massquishy/app/manifest.json';
/** At a cold start the game waits this long for the manifest. */
export const MANIFEST_TIMEOUT_MS = 5000;
/** At a cold start the game waits this long for the download; after that it starts and the bundle loads later. */
export const LAUNCH_DOWNLOAD_WAIT_MS = 10_000;
/** For a server with a newer protocol the player waits this long for the download. */
export const SERVER_DOWNLOAD_WAIT_MS = 30_000;
/** At the natural breaks of the game the manifest is read at most this often. */
export const BREAK_CHECK_INTERVAL_MS = 5 * 60_000;
/** After this long in the background the app reads the manifest again when it comes back. */
export const LONG_BACKGROUND_MS = 30 * 60_000;

// The storage keys keep the old name of the game (Massball), like the other keys.
/** The versions that did not start on this device (the plugin went back): never downloaded again. */
const FAILED_KEY = 'massball.liveUpdate.failed';
/** The version the app switched to: its first start does not read the manifest again. */
const SWITCHED_KEY = 'massball.liveUpdate.switched';
const MAX_FAILED = 10;

/** A web bundle in the manifest. */
export interface BundleManifest {
  /** "<UTC commit time>-<short hash>", for example "20261211153012-abc1234". */
  version: string;
  /** The https address of the zip. */
  url: string;
  /** The lowest native level (NATIVE_LEVEL in capacitor.config.ts) that can run the bundle. */
  minNative: number;
  /** The SHA-256 of the zip (hex): the plugin checks the download with it. */
  sha256: string;
}

const VERSION_PATTERN = /^(\d{14})-[0-9a-f]{4,40}$/;

/** The bundle in a manifest, or null when the manifest is not valid. A relative `url` is relative to the manifest. */
export function parseManifest(body: unknown, manifestUrl: string = MANIFEST_URL): BundleManifest | null {
  if (!body || typeof body !== 'object') return null;
  const m = body as { version?: unknown; url?: unknown; minNative?: unknown; sha256?: unknown };
  if (typeof m.version !== 'string' || !VERSION_PATTERN.test(m.version)) return null;
  if (typeof m.minNative !== 'number' || !Number.isInteger(m.minNative) || m.minNative < 0) return null;
  if (typeof m.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(m.sha256)) return null;
  if (typeof m.url !== 'string') return null;
  let url: URL;
  try {
    url = new URL(m.url, manifestUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  return { version: m.version, url: url.href, minNative: m.minNative, sha256: m.sha256.toLowerCase() };
}

/** The commit time of a bundle version as a number (YYYYMMDDhhmmss), or null for another form ("0-local"). */
function versionTime(version: string): number | null {
  const match = VERSION_PATTERN.exec(version);
  return match ? Number(match[1]) : null;
}

/** True when `candidate` is a newer bundle than `installed`. A build without a version ("0-local") is older than all. */
export function isNewerBundle(candidate: string, installed: string): boolean {
  const c = versionTime(candidate);
  if (c === null) return false;
  const i = versionTime(installed);
  return i === null || c > i;
}

/** The native level of the app from the plugin's "builtin version", or 0 when it is not a number. */
export function parseNativeLevel(builtinVersion: unknown): number {
  const level = typeof builtinVersion === 'string' && /^\d+$/.test(builtinVersion.trim()) ? Number(builtinVersion) : 0;
  return Number.isSafeInteger(level) ? level : 0;
}

/**
 * What to do with the manifest:
 * - 'update': a newer bundle that this app can run;
 * - 'app-store': a newer bundle that needs a newer native app (its `minNative` is too high);
 * - 'none': no manifest, nothing newer, or a version that did not start on this device.
 */
export type UpdateDecision = 'update' | 'app-store' | 'none';

export function decideUpdate(
  installed: string,
  nativeLevel: number,
  manifest: BundleManifest | null,
  failed: readonly string[],
): UpdateDecision {
  if (!manifest || !isNewerBundle(manifest.version, installed) || failed.includes(manifest.version)) return 'none';
  return manifest.minNative <= nativeLevel ? 'update' : 'app-store';
}

/** True when a natural break may read the manifest again: the first time, then every `interval` ms. */
export function checkDue(now: number, lastCheck: number | null, interval: number = BREAK_CHECK_INTERVAL_MS): boolean {
  return lastCheck === null || now - lastCheck >= interval;
}

/** Where the game is, for the choice of a safe moment to switch bundles. */
export interface GameMoment {
  /** The start screen, a life, the death or match-end screen, or the tutorial. */
  state: 'menu' | 'playing' | 'dead' | 'tutorial';
  /** A text field has the focus (the player types a name). */
  typing: boolean;
}

/** True when a reload loses nothing: on the start, death or match-end screen, and nobody types. */
export function safeToSwitch(moment: GameMoment): boolean {
  return (moment.state === 'menu' || moment.state === 'dead') && !moment.typing;
}

/** Adds a version to the list of versions that did not start (the newest `max` stay). */
export function addFailed(failed: readonly string[], version: string, max: number = MAX_FAILED): string[] {
  return [...failed.filter((v) => v !== version), version].slice(-max);
}

/** The value of `promise`, or `fallback` when it takes longer than `ms`. */
export function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => resolve(fallback), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** The manifest, or null (no network, no answer within `timeoutMs`, or not valid). */
export async function fetchManifest(
  url: string = MANIFEST_URL,
  timeoutMs: number = MANIFEST_TIMEOUT_MS,
  fetchFn: typeof fetch = fetch,
): Promise<BundleManifest | null> {
  const abort = new AbortController();
  const load = async (): Promise<BundleManifest | null> => {
    try {
      // GitHub Pages lets caches keep a file for 10 minutes: the time parameter skips them.
      const res = await fetchFn(`${url}?t=${Date.now()}`, { cache: 'no-store', credentials: 'omit', signal: abort.signal });
      return res.ok ? parseManifest(await res.json(), url) : null;
    } catch {
      return null;
    }
  };
  const manifest = await within(load(), timeoutMs, null);
  abort.abort();
  return manifest;
}

function readFailed(): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(FAILED_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function writeFailed(list: readonly string[]): void {
  try {
    localStorage.setItem(FAILED_KEY, JSON.stringify(list));
  } catch {
    // Private mode: the list lasts until the app closes.
  }
}

/** The version the app switched to before this start (read once). */
function takeSwitched(): string | null {
  try {
    const version = localStorage.getItem(SWITCHED_KEY);
    localStorage.removeItem(SWITCHED_KEY);
    return version;
  } catch {
    return null;
  }
}

function setSwitched(version: string | null): void {
  try {
    if (version) localStorage.setItem(SWITCHED_KEY, version);
    else localStorage.removeItem(SWITCHED_KEY);
  } catch {
    // Private mode: the first start of the new bundle reads the manifest again. That is fine.
  }
}

/**
 * The live updates of the iOS app (see the top of this file). `create` gives
 * null on the web, in the PWA and on Android: there the service worker and
 * the stores update the game.
 */
export class LiveUpdater {
  private failed = readFailed();
  private lastCheck: number | null = null;
  /** A downloaded bundle that waits for a safe moment. */
  private ready: BundleInfo | null = null;
  private downloading: Promise<BundleInfo | null> | null = null;
  private pausedAt: number | null = null;
  private isSafe: () => boolean = () => false;

  private constructor(
    private readonly updater: CapacitorUpdaterPlugin,
    private readonly nativeLevel: number,
    private readonly root: HTMLElement,
  ) {}

  /** iOS app only: the updater, or null. `root` gets the "Updating…" text. */
  static async create(root: HTMLElement): Promise<LiveUpdater | null> {
    if (Capacitor.getPlatform() !== 'ios') return null;
    try {
      const { CapacitorUpdater } = await import('@capgo/capacitor-updater');
      const { version } = await CapacitorUpdater.getBuiltinVersion();
      const live = new LiveUpdater(CapacitorUpdater, parseNativeLevel(version), root);
      // A bundle that did not start: the plugin went back to the bundle before it.
      const failed = await CapacitorUpdater.getFailedUpdate();
      if (failed?.bundle.version) live.markFailed(failed.bundle.version);
      return live;
    } catch {
      return null;
    }
  }

  /**
   * Cold start, before the start screen: reads the manifest and switches to
   * a newer bundle when its download takes 10 s or less. Resolves false when
   * the game starts with this bundle; on a switch it does not resolve (the
   * page reloads).
   */
  async atLaunch(): Promise<boolean> {
    this.lastCheck = Date.now();
    // The first start after a switch: the manifest was read a moment ago.
    if (takeSwitched() === BUNDLE_VERSION) return false;
    const manifest = await fetchManifest();
    if (!manifest || this.decide(manifest) !== 'update') return false;
    return this.downloadAndSwitch(manifest, LAUNCH_DOWNLOAD_WAIT_MS);
  }

  /** Tells the plugin that this bundle started the game. Without it, a new bundle goes back to the one before after 10 s. */
  confirmStart(): void {
    void this.updater.notifyAppReady().catch(() => undefined);
  }

  /**
   * After `confirmStart`: `isSafe` tells when a switch loses nothing. When
   * the app goes to the background at a safe moment, a downloaded bundle
   * loads; after a long time in the background the app reads the manifest again.
   */
  watch(isSafe: () => boolean): void {
    this.isSafe = isSafe;
    void import('@capacitor/app').then(({ App }) => {
      void App.addListener('pause', () => {
        this.pausedAt = Date.now();
        if (this.ready && this.isSafe()) void this.switchTo(this.ready);
      });
      void App.addListener('resume', () => {
        const away = this.pausedAt === null ? 0 : Date.now() - this.pausedAt;
        this.pausedAt = null;
        if (away >= LONG_BACKGROUND_MS) this.check();
      });
    });
  }

  /** A natural break (death screen, end of a match): reads the manifest at most every 5 minutes and downloads a newer bundle in the background. */
  checkAtBreak(): void {
    if (checkDue(Date.now(), this.lastCheck)) this.check();
  }

  /** True when a downloaded bundle waits for a safe moment. */
  get hasReady(): boolean {
    return this.ready !== null;
  }

  /**
   * At a safe moment (the player goes to a new life or to the start screen):
   * shows "Updating…" and switches to the downloaded bundle. Resolves false
   * when there is none or the switch failed; on a switch it does not resolve.
   */
  applyReady(): Promise<boolean> {
    return this.ready ? this.switchTo(this.ready) : Promise.resolve(false);
  }

  /**
   * The server speaks a newer protocol: switches to a compatible newer
   * bundle now. Resolves false when there is none (then only a new app from
   * the App Store helps) or the game is not at a safe moment.
   */
  async updateForServer(): Promise<boolean> {
    if (this.ready) return this.isSafe() ? this.switchTo(this.ready) : false;
    this.lastCheck = Date.now();
    const manifest = await fetchManifest();
    if (!manifest || this.decide(manifest) !== 'update' || !this.isSafe()) return false;
    return this.downloadAndSwitch(manifest, SERVER_DOWNLOAD_WAIT_MS);
  }

  private decide(manifest: BundleManifest): UpdateDecision {
    return decideUpdate(BUNDLE_VERSION, this.nativeLevel, manifest, this.failed);
  }

  /** Reads the manifest and downloads a newer bundle in the background. */
  private check(): void {
    this.lastCheck = Date.now();
    void fetchManifest().then((manifest) => {
      if (manifest && this.decide(manifest) === 'update') void this.download(manifest);
    });
  }

  /** "Updating…" while the bundle downloads; a switch when it comes within `waitMs`, else the download goes on in the background. */
  private async downloadAndSwitch(manifest: BundleManifest, waitMs: number): Promise<boolean> {
    showUpdating(this.root);
    const bundle = await within(this.download(manifest), waitMs, null);
    if (bundle) return this.switchTo(bundle);
    hideUpdating(this.root);
    return false;
  }

  /** Downloads the bundle of the manifest (one download at a time). Resolves null when that fails. */
  private download(manifest: BundleManifest): Promise<BundleInfo | null> {
    if (this.ready?.version === manifest.version) return Promise.resolve(this.ready);
    if (this.downloading) return this.downloading;
    const run = (async (): Promise<BundleInfo | null> => {
      try {
        const bundle =
          (await this.downloaded(manifest.version)) ??
          (await this.updater.download({ url: manifest.url, version: manifest.version, checksum: manifest.sha256 }));
        const old = this.ready;
        this.ready = bundle;
        if (old && old.id !== bundle.id) void this.updater.delete({ id: old.id }).catch(() => undefined);
        return bundle;
      } catch {
        // No network, or the zip did not match its checksum: the next check tries again.
        return null;
      } finally {
        this.downloading = null;
      }
    })();
    this.downloading = run;
    return run;
  }

  /** A bundle of `version` that an earlier start downloaded and did not use yet. */
  private async downloaded(version: string): Promise<BundleInfo | null> {
    const { bundles } = await this.updater.list();
    return bundles.find((b) => b.version === version && (b.status === 'pending' || b.status === 'success')) ?? null;
  }

  /** Shows "Updating…" and reloads the page into `bundle`. Resolves false when the plugin refuses it. */
  private async switchTo(bundle: BundleInfo): Promise<boolean> {
    showUpdating(this.root);
    setSwitched(bundle.version);
    try {
      await this.updater.set({ id: bundle.id });
      // The page reloads: nothing after this line runs.
      return true;
    } catch {
      setSwitched(null);
      hideUpdating(this.root);
      this.markFailed(bundle.version);
      this.ready = null;
      void this.updater.delete({ id: bundle.id }).catch(() => undefined);
      return false;
    }
  }

  private markFailed(version: string): void {
    this.failed = addFailed(this.failed, version);
    writeFailed(this.failed);
  }
}
