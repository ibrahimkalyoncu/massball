import { Capacitor } from '@capacitor/core';

/**
 * True in the App Store and Google Play apps (Capacitor), false in a browser.
 * The native apps have no service worker, no "Add to Home Screen" tip, and
 * vibrate through the native haptics (iPhone browsers cannot vibrate).
 */
export const isNativeApp: boolean = Capacitor.isNativePlatform();
