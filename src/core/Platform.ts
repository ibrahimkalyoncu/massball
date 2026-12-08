import { Capacitor } from '@capacitor/core';

/**
 * True in the App Store and Google Play apps (Capacitor), false in a browser.
 * The native apps have no service worker, no "Add to Home Screen" tip, and
 * vibrate through the native haptics (iPhone browsers cannot vibrate).
 */
export const isNativeApp: boolean = Capacitor.isNativePlatform();

/**
 * The Android back button (native app only). The handler returns false when
 * it has nothing to close: then the app goes to the background, as Android
 * apps do on their first screen.
 */
export function onBackButton(handler: () => boolean): void {
  if (Capacitor.getPlatform() !== 'android') return;
  void import('@capacitor/app').then(({ App }) => {
    void App.addListener('backButton', () => {
      if (!handler()) void App.minimizeApp();
    });
  });
}
