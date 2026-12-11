import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFailed,
  BREAK_CHECK_INTERVAL_MS,
  BUNDLE_VERSION,
  checkDue,
  decideUpdate,
  fetchManifest,
  isNewerBundle,
  LAUNCH_DOWNLOAD_WAIT_MS,
  LiveUpdater,
  LONG_BACKGROUND_MS,
  MANIFEST_TIMEOUT_MS,
  MANIFEST_URL,
  parseManifest,
  parseNativeLevel,
  safeToSwitch,
  within,
  type BundleManifest,
} from '../src/core/LiveUpdate';

// The updater runs on iOS only: the tests play the iOS app with a fake plugin.
const fake = vi.hoisted(() => ({
  plugin: {
    getBuiltinVersion: vi.fn(),
    getFailedUpdate: vi.fn(),
    notifyAppReady: vi.fn(),
    list: vi.fn(),
    download: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  },
  listeners: new Map<string, () => void>(),
  showUpdating: vi.fn(),
  hideUpdating: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => 'ios', isNativePlatform: () => true } }));
vi.mock('@capgo/capacitor-updater', () => ({ CapacitorUpdater: fake.plugin }));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (event: string, fn: () => void) => {
      fake.listeners.set(event, fn);
      return Promise.resolve({ remove: () => Promise.resolve() });
    },
  },
}));
vi.mock('../src/ui/UpdateScreen', () => ({ showUpdating: fake.showUpdating, hideUpdating: fake.hideUpdating }));

const SHA = 'a'.repeat(64);
const NEWER = '29991231235959-abc1234';
const NEWEST = '29991231235960-def5678';

function manifest(over: Partial<BundleManifest> = {}): BundleManifest {
  return { version: '20261211153012-abc1234', url: 'https://example.com/app/bundle.zip', minNative: 1, sha256: SHA, ...over };
}

describe('live update manifest', () => {
  it('reads a valid manifest', () => {
    expect(parseManifest({ version: '20261211153012-abc1234', url: 'https://cdn.example.com/b.zip', minNative: 1, sha256: SHA })).toEqual({
      version: '20261211153012-abc1234',
      url: 'https://cdn.example.com/b.zip',
      minNative: 1,
      sha256: SHA,
    });
    // A relative address is next to the manifest; the checksum may be in capitals.
    expect(parseManifest({ version: '20261211153012-abc1234', url: 'bundle-20261211153012-abc1234.zip', minNative: 0, sha256: SHA.toUpperCase() })).toEqual({
      version: '20261211153012-abc1234',
      url: 'https://ibrahimkalyoncu.github.io/massquishy/app/bundle-20261211153012-abc1234.zip',
      minNative: 0,
      sha256: SHA,
    });
  });

  it('refuses a zip that is not on https', () => {
    const base = { version: '20261211153012-abc1234', minNative: 1, sha256: SHA };
    expect(parseManifest({ ...base, url: 'http://example.com/b.zip' })).toBeNull();
    expect(parseManifest({ ...base, url: 'javascript:alert(1)' })).toBeNull();
    expect(parseManifest({ ...base, url: 'file:///b.zip' })).toBeNull();
    // A relative address next to a manifest on plain http.
    expect(parseManifest({ ...base, url: 'b.zip' }, 'http://example.com/app/manifest.json')).toBeNull();
  });

  it('refuses a bad manifest', () => {
    const good = { version: '20261211153012-abc1234', url: 'https://example.com/b.zip', minNative: 1, sha256: SHA };
    for (const body of [
      null,
      'oops',
      42,
      [],
      { ...good, version: undefined },
      { ...good, version: '1.2.3' },
      { ...good, version: '20261211-abc1234' },
      { ...good, url: undefined },
      { ...good, url: 'https://' },
      { ...good, minNative: '1' },
      { ...good, minNative: 1.5 },
      { ...good, minNative: -1 },
      { ...good, sha256: undefined },
      { ...good, sha256: 'abc' },
      { ...good, sha256: 'z'.repeat(64) },
    ]) {
      expect(parseManifest(body), JSON.stringify(body)).toBeNull();
    }
  });

  it('reads the native level the plugin gives back', () => {
    expect(parseNativeLevel('1')).toBe(1);
    expect(parseNativeLevel(' 12 ')).toBe(12);
    // Not a level (the native version when the config has none): no live update needs it.
    expect(parseNativeLevel('1.0')).toBe(0);
    expect(parseNativeLevel('')).toBe(0);
    expect(parseNativeLevel(undefined)).toBe(0);
  });
});

describe('live update decision', () => {
  it('compares bundle versions by commit time', () => {
    expect(isNewerBundle('20261211153013-aaaaaaa', '20261211153012-bbbbbbb')).toBe(true);
    expect(isNewerBundle('20261211153012-aaaaaaa', '20261211153012-bbbbbbb')).toBe(false);
    expect(isNewerBundle('20261211153011-aaaaaaa', '20261211153012-bbbbbbb')).toBe(false);
    expect(isNewerBundle('20270101000000-aaaaaaa', '20261231235959-bbbbbbb')).toBe(true);
    // A build without git is older than every published bundle.
    expect(isNewerBundle('20261211153012-aaaaaaa', '0-local')).toBe(true);
    expect(isNewerBundle('0-local', '20261211153012-aaaaaaa')).toBe(false);
  });

  it('updates to a newer bundle that the native app can run', () => {
    expect(decideUpdate('20261211000000-aaaaaaa', 1, manifest(), [])).toBe('update');
    expect(decideUpdate('20261211000000-aaaaaaa', 2, manifest(), [])).toBe('update');
    expect(decideUpdate('20261211000000-aaaaaaa', 0, manifest({ minNative: 0 }), [])).toBe('update');
  });

  it('keeps the bundle when the manifest has nothing newer', () => {
    expect(decideUpdate('20261211153012-abc1234', 1, manifest(), [])).toBe('none');
    expect(decideUpdate('20261212000000-fffffff', 1, manifest(), [])).toBe('none');
    // No manifest: no network, no answer in time, or not valid.
    expect(decideUpdate('20261211000000-aaaaaaa', 1, null, [])).toBe('none');
  });

  it('needs the App Store when minNative is too high', () => {
    expect(decideUpdate('20261211000000-aaaaaaa', 1, manifest({ minNative: 2 }), [])).toBe('app-store');
    expect(decideUpdate('20261211000000-aaaaaaa', 0, manifest(), [])).toBe('app-store');
  });

  it('never downloads again a version that did not start on this device', () => {
    expect(decideUpdate('20261211000000-aaaaaaa', 1, manifest(), ['20261211153012-abc1234'])).toBe('none');
    expect(addFailed(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(addFailed(['a', 'b'], 'a')).toEqual(['b', 'a']);
    expect(addFailed(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd']);
  });

  it('reads the manifest at the natural breaks at most every 5 minutes', () => {
    expect(BREAK_CHECK_INTERVAL_MS).toBe(5 * 60_000);
    expect(checkDue(1_000_000, null)).toBe(true);
    expect(checkDue(1_000_000, 1_000_000 - 4 * 60_000)).toBe(false);
    expect(checkDue(1_000_000, 1_000_000 - 5 * 60_000)).toBe(true);
  });

  it('switches bundles only at a safe moment', () => {
    expect(safeToSwitch({ state: 'menu', typing: false })).toBe(true);
    expect(safeToSwitch({ state: 'dead', typing: false })).toBe(true);
    // A life in progress (also with the pause menu open), the tutorial, or a name being typed.
    expect(safeToSwitch({ state: 'playing', typing: false })).toBe(false);
    expect(safeToSwitch({ state: 'tutorial', typing: false })).toBe(false);
    expect(safeToSwitch({ state: 'menu', typing: true })).toBe(false);
  });
});

describe('live update manifest download', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the manifest with a plain GET past the caches', async () => {
    const body = { version: '20261211153012-abc1234', url: 'b.zip', minNative: 1, sha256: SHA };
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(body)));
    expect(await fetchManifest(MANIFEST_URL, 5000, fetchFn)).toEqual({ ...body, url: 'https://ibrahimkalyoncu.github.io/massquishy/app/b.zip' });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/^https:\/\/ibrahimkalyoncu\.github\.io\/massquishy\/app\/manifest\.json\?t=\d+$/);
    // No body, no headers, no cookies: the check sends no personal data.
    expect(init.method).toBeUndefined();
    expect(init.body).toBeUndefined();
    expect(init.headers).toBeUndefined();
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
  });

  it('gives null for an error, a bad answer or no network', async () => {
    expect(await fetchManifest(MANIFEST_URL, 5000, async () => new Response('missing', { status: 404 }))).toBeNull();
    expect(await fetchManifest(MANIFEST_URL, 5000, async () => new Response('<html>'))).toBeNull();
    expect(await fetchManifest(MANIFEST_URL, 5000, async () => new Response('{"version":"x"}'))).toBeNull();
    expect(
      await fetchManifest(MANIFEST_URL, 5000, async () => {
        throw new TypeError('Load failed');
      }),
    ).toBeNull();
  });

  it('gives up after the timeout', async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    const hang = (_url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      signal = init?.signal ?? undefined;
      return new Promise(() => undefined);
    };
    const result = fetchManifest(MANIFEST_URL, MANIFEST_TIMEOUT_MS, hang);
    await vi.advanceTimersByTimeAsync(MANIFEST_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBeNull();
    expect(signal?.aborted).toBe(true);
  });

  it('waits for a promise for a limited time', async () => {
    vi.useFakeTimers();
    await expect(within(Promise.resolve('done'), 100, 'late')).resolves.toBe('done');
    const slow = within(new Promise<string>(() => undefined), 100, 'late');
    await vi.advanceTimersByTimeAsync(100);
    await expect(slow).resolves.toBe('late');
  });
});

describe('live updates in the iOS app', () => {
  const root = {} as HTMLElement;
  const storage = new Map<string, string>();
  let served: unknown;

  /** The manifest on the server. */
  function serve(version: string, minNative = 1): void {
    served = { version, url: `bundle-${version}.zip`, minNative, sha256: SHA };
  }

  function bundle(id: string, version: string): { id: string; version: string; downloaded: string; checksum: string; status: string } {
    return { id, version, downloaded: '', checksum: SHA, status: 'pending' };
  }

  async function launch(): Promise<LiveUpdater> {
    const updater = await LiveUpdater.create(root);
    if (!updater) throw new Error('no updater');
    return updater;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    storage.clear();
    fake.listeners.clear();
    served = null;
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (served ? new Response(JSON.stringify(served)) : new Response('', { status: 404 }))),
    );
    fake.plugin.getBuiltinVersion.mockResolvedValue({ version: '1' });
    fake.plugin.getFailedUpdate.mockResolvedValue(null);
    fake.plugin.notifyAppReady.mockResolvedValue({});
    fake.plugin.list.mockResolvedValue({ bundles: [] });
    fake.plugin.download.mockImplementation(async ({ version }: { version: string }) => bundle(`id-${version}`, version));
    // A switch reloads the page: the call never comes back.
    fake.plugin.set.mockReturnValue(new Promise(() => undefined));
    fake.plugin.delete.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('switches to a newer bundle before the start screen', async () => {
    serve(NEWER);
    const updater = await launch();
    let started = false;
    void updater.atLaunch().then(() => (started = true));
    await vi.waitFor(() => expect(fake.plugin.set).toHaveBeenCalledWith({ id: `id-${NEWER}` }));
    expect(fake.plugin.download).toHaveBeenCalledWith({
      url: `https://ibrahimkalyoncu.github.io/massquishy/app/bundle-${NEWER}.zip`,
      version: NEWER,
      checksum: SHA,
    });
    expect(fake.showUpdating).toHaveBeenCalled();
    expect(started).toBe(false);
  });

  it('starts the game when there is nothing newer, or no manifest', async () => {
    serve(BUNDLE_VERSION);
    expect(await (await launch()).atLaunch()).toBe(false);
    served = null;
    expect(await (await launch()).atLaunch()).toBe(false);
    expect(fake.plugin.download).not.toHaveBeenCalled();
    expect(fake.showUpdating).not.toHaveBeenCalled();
  });

  it('does not download a bundle that needs a newer native app', async () => {
    serve(NEWER, 2);
    expect(await (await launch()).atLaunch()).toBe(false);
    expect(fake.plugin.download).not.toHaveBeenCalled();
  });

  it('uses a bundle that an earlier start downloaded', async () => {
    serve(NEWER);
    fake.plugin.list.mockResolvedValue({ bundles: [bundle('builtin', '1'), bundle('kept', NEWER)] });
    void (await launch()).atLaunch();
    await vi.waitFor(() => expect(fake.plugin.set).toHaveBeenCalledWith({ id: 'kept' }));
    expect(fake.plugin.download).not.toHaveBeenCalled();
  });

  it('starts with the current bundle when the download is slow, and switches at the next safe moment', async () => {
    vi.useFakeTimers();
    serve(NEWER);
    let finish: (b: unknown) => void = () => undefined;
    fake.plugin.download.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const updater = await launch();
    const started = updater.atLaunch();
    await vi.advanceTimersByTimeAsync(LAUNCH_DOWNLOAD_WAIT_MS);
    await expect(started).resolves.toBe(false);
    expect(fake.hideUpdating).toHaveBeenCalled();
    expect(updater.hasReady).toBe(false);
    // The download goes on while the game runs.
    finish(bundle('late', NEWER));
    await vi.advanceTimersByTimeAsync(0);
    expect(updater.hasReady).toBe(true);
    expect(fake.plugin.set).not.toHaveBeenCalled();
    // The player taps "Play again" or "Menu".
    void updater.applyReady();
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.plugin.set).toHaveBeenCalledWith({ id: 'late' });
  });

  it('starts with the current bundle when the download fails', async () => {
    serve(NEWER);
    fake.plugin.download.mockRejectedValue(new Error('Failed to download'));
    const updater = await launch();
    expect(await updater.atLaunch()).toBe(false);
    expect(fake.hideUpdating).toHaveBeenCalled();
    expect(updater.hasReady).toBe(false);
  });

  it('does not read the manifest again at the first start after a switch', async () => {
    storage.set('massball.liveUpdate.switched', BUNDLE_VERSION);
    serve(NEWER);
    expect(await (await launch()).atLaunch()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(storage.has('massball.liveUpdate.switched')).toBe(false);
  });

  it('confirms the start of the bundle to the plugin', async () => {
    (await launch()).confirmStart();
    expect(fake.plugin.notifyAppReady).toHaveBeenCalledTimes(1);
  });

  it('never downloads again a version that the plugin rolled back', async () => {
    serve(NEWER);
    fake.plugin.getFailedUpdate.mockResolvedValue({ bundle: bundle('bad', NEWER) });
    expect(await (await launch()).atLaunch()).toBe(false);
    expect(fake.plugin.download).not.toHaveBeenCalled();
    expect(JSON.parse(storage.get('massball.liveUpdate.failed') ?? '[]')).toEqual([NEWER]);
    // Also at the next start, when the plugin no longer reports it.
    fake.plugin.getFailedUpdate.mockResolvedValue(null);
    expect(await (await launch()).atLaunch()).toBe(false);
    expect(fake.plugin.download).not.toHaveBeenCalled();
    // A newer fix comes through.
    serve(NEWEST);
    void (await launch()).atLaunch();
    await vi.waitFor(() => expect(fake.plugin.set).toHaveBeenCalledWith({ id: `id-${NEWEST}` }));
  });

  it('goes on with the game when the plugin refuses the switch, and does not try that version again', async () => {
    serve(NEWER);
    fake.plugin.set.mockRejectedValue(new Error('Update failed'));
    const updater = await launch();
    expect(await updater.atLaunch()).toBe(false);
    expect(fake.hideUpdating).toHaveBeenCalled();
    expect(storage.has('massball.liveUpdate.switched')).toBe(false);
    updater.watch(() => true);
    expect(await updater.updateForServer()).toBe(false);
    expect(fake.plugin.download).toHaveBeenCalledTimes(1);
  });

  it('looks for a new bundle at the natural breaks at most every 5 minutes, and downloads it in the background', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    serve(BUNDLE_VERSION);
    const updater = await launch();
    await updater.atLaunch();
    expect(fetch).toHaveBeenCalledTimes(1);
    // Deaths soon after the start: no new request.
    updater.checkAtBreak();
    vi.advanceTimersByTime(4 * 60_000);
    updater.checkAtBreak();
    expect(fetch).toHaveBeenCalledTimes(1);
    // A new deploy; the next break after 5 minutes reads the manifest.
    serve(NEWER);
    vi.advanceTimersByTime(60_000);
    updater.checkAtBreak();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(fake.plugin.download).toHaveBeenCalledTimes(1);
    expect(updater.hasReady).toBe(true);
    // No switch during play: only at the next safe moment.
    expect(fake.plugin.set).not.toHaveBeenCalled();
    expect(fake.showUpdating).not.toHaveBeenCalled();
  });

  it('switches when the app goes to the background at a safe moment, never during play', async () => {
    serve(NEWER);
    const updater = await launch();
    let safe = false;
    updater.watch(() => safe);
    updater.checkAtBreak();
    await vi.waitFor(() => expect(updater.hasReady).toBe(true));
    await vi.waitFor(() => expect(fake.listeners.has('pause')).toBe(true));
    fake.listeners.get('pause')?.();
    expect(fake.plugin.set).not.toHaveBeenCalled();
    safe = true;
    fake.listeners.get('pause')?.();
    expect(fake.plugin.set).toHaveBeenCalledWith({ id: `id-${NEWER}` });
  });

  it('reads the manifest again after a long time in the background', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    serve(BUNDLE_VERSION);
    const updater = await launch();
    await updater.atLaunch();
    updater.watch(() => false);
    await vi.advanceTimersByTimeAsync(0);
    const pause = fake.listeners.get('pause');
    const resume = fake.listeners.get('resume');
    if (!pause || !resume) throw new Error('no listeners');
    // A short time away: no request.
    pause();
    vi.advanceTimersByTime(60_000);
    resume();
    expect(fetch).toHaveBeenCalledTimes(1);
    pause();
    vi.advanceTimersByTime(LONG_BACKGROUND_MS);
    resume();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('for a server with a newer protocol: switches when a compatible bundle exists, else the app must update', async () => {
    serve(NEWER, 2);
    const updater = await launch();
    let safe = true;
    updater.watch(() => safe);
    expect(await updater.updateForServer()).toBe(false);
    // Not at a safe moment (the tutorial started meanwhile).
    serve(NEWER);
    safe = false;
    expect(await updater.updateForServer()).toBe(false);
    expect(fake.plugin.set).not.toHaveBeenCalled();
    safe = true;
    void updater.updateForServer();
    await vi.waitFor(() => expect(fake.plugin.set).toHaveBeenCalledWith({ id: `id-${NEWER}` }));
    expect(fake.showUpdating).toHaveBeenCalled();
  });

  it('is off outside the iOS app', async () => {
    const core = await import('@capacitor/core');
    const spy = vi.spyOn(core.Capacitor, 'getPlatform').mockReturnValue('web');
    expect(await LiveUpdater.create(root)).toBeNull();
    spy.mockReturnValue('android');
    expect(await LiveUpdater.create(root)).toBeNull();
    spy.mockRestore();
  });
});
