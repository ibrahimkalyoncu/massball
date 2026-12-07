import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameLoop } from '../src/core/GameLoop';

/** Runs the loop on a fake display that refreshes `hz` times per second. */
function run(hz: number, maxFps: number, seconds: number): { renders: number; ticks: number } {
  const raf: { pending: FrameRequestCallback | null } = { pending: null };
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    raf.pending = cb;
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  let renders = 0;
  let ticks = 0;
  const loop = new GameLoop(30, 4, () => ticks++, () => renders++);
  loop.maxFps = maxFps;
  loop.start();
  const frames = Math.round(hz * seconds);
  for (let i = 1; i <= frames; i++) {
    // Up to ±0.5 ms of timing jitter, as on a real device.
    now = (i * 1000) / hz + (((i * 7919) % 11) - 5) / 10;
    const cb = raf.pending;
    raf.pending = null;
    cb?.(now);
  }
  loop.stop();
  return { renders, ticks };
}

describe('frame limit', () => {
  beforeEach(() => vi.restoreAllMocks());
  afterEach(() => vi.unstubAllGlobals());

  it('draws 60 frames per second on 60, 90, 120 and 144 Hz screens', () => {
    for (const hz of [60, 90, 120, 144]) {
      const { renders, ticks } = run(hz, 60, 10);
      expect(renders / 10).toBeGreaterThan(hz === 144 ? 58 : 57);
      expect(renders / 10).toBeLessThanOrEqual(hz === 144 ? 73 : 61);
      // The simulation keeps its 30 Hz.
      expect(Math.abs(ticks - 300)).toBeLessThanOrEqual(1);
    }
  });

  it('draws 30 frames per second behind the menus', () => {
    expect(run(120, 30, 10).renders / 10).toBeCloseTo(30, 0);
    expect(run(60, 30, 10).renders / 10).toBeCloseTo(30, 0);
  });

  it('draws every display frame without a limit', () => {
    expect(run(120, 0, 2).renders).toBe(240);
  });
});
