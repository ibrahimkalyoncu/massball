import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { isNativeApp } from '../core/Platform';

/**
 * True when the device can vibrate: the native apps (haptic engine), or a
 * touch browser with `navigator.vibrate` (Android). Desktop Chrome has the
 * function too, but nothing to vibrate; iPhone browsers do not have it.
 */
export function canVibrate(): boolean {
  if (isNativeApp) return true;
  return typeof navigator.vibrate === 'function' && window.matchMedia('(any-pointer: coarse)').matches;
}

/**
 * Plays a vibration pattern in ms (on, off, on, ...). In the native apps each
 * "on" part becomes one tap of the haptic engine: light below 25 ms, medium
 * below 50 ms, heavy from 50 ms.
 */
export function vibrate(pattern: number | number[]): void {
  if (!isNativeApp) {
    try {
      navigator.vibrate(pattern);
    } catch {
      // Some browsers refuse it without a recent tap. Nothing to do.
    }
    return;
  }
  const parts = typeof pattern === 'number' ? [pattern] : pattern;
  let at = 0;
  for (let i = 0; i < parts.length; i += 2) {
    const ms = parts[i];
    const style = ms < 25 ? ImpactStyle.Light : ms < 50 ? ImpactStyle.Medium : ImpactStyle.Heavy;
    if (at === 0) tap(style);
    else setTimeout(() => tap(style), at);
    at += ms + (parts[i + 1] ?? 0);
  }
}

function tap(style: ImpactStyle): void {
  Haptics.impact({ style }).catch(() => {
    // No haptic engine (an iPad, an old phone): nothing to do.
  });
}
