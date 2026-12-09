import { describe, expect, it } from 'vitest';
import { APP_STORE_URL, BUNDLE_ID, compareVersions, parseLookup, requiredUpdate } from '../src/core/AppUpdate';

describe('forced app update', () => {
  it('compares dotted versions by number', () => {
    expect(compareVersions('1.0', '1.0')).toBe(0);
    expect(compareVersions('1', '1.0.0')).toBe(0);
    expect(compareVersions('1.1', '1.0')).toBeGreaterThan(0);
    expect(compareVersions('1.10', '1.9')).toBeGreaterThan(0);
    expect(compareVersions('1.0', '1.0.1')).toBeLessThan(0);
    expect(compareVersions('2.0', '10.0')).toBeLessThan(0);
  });

  it('reads the live release from the App Store lookup', () => {
    const url = 'https://apps.apple.com/us/app/massquishy/id6845115514?uo=4';
    expect(parseLookup({ resultCount: 1, results: [{ bundleId: BUNDLE_ID, version: '1.2', trackViewUrl: url }] })).toEqual({ version: '1.2', url });
    // Not released yet (the first App Review): nothing to compare with.
    expect(parseLookup({ resultCount: 0, results: [] })).toBeNull();
    // Another app, a broken answer or a strange link.
    expect(parseLookup({ results: [{ bundleId: 'com.other.app', version: '9.0' }] })).toBeNull();
    expect(parseLookup('oops')).toBeNull();
    expect(parseLookup({ results: [{ bundleId: BUNDLE_ID, version: '1.2', trackViewUrl: 'javascript:alert(1)' }] })).toEqual({
      version: '1.2',
      url: APP_STORE_URL,
    });
  });

  it('asks for an update only when the store has a newer version', () => {
    const release = { version: '1.1', url: APP_STORE_URL };
    expect(requiredUpdate('1.0', release)).toBe(release);
    // The same version, or a newer build in App Review or TestFlight.
    expect(requiredUpdate('1.1', release)).toBeNull();
    expect(requiredUpdate('1.2', release)).toBeNull();
    // No answer from Apple: the game runs.
    expect(requiredUpdate('1.0', null)).toBeNull();
  });
});
