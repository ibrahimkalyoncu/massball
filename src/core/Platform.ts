import { Capacitor } from '@capacitor/core';

/**
 * True in the App Store and Google Play apps (Capacitor), false in a browser.
 * The native apps have no service worker, no "Add to Home Screen" tip, and
 * vibrate through the native haptics (iPhone browsers cannot vibrate).
 */
export const isNativeApp: boolean = Capacitor.isNativePlatform();

/** The most the page can be short of the screen and still get the fix below (a status bar is about 60 px). */
const MAX_HEIGHT_FIX = 80;

/**
 * iPhone home-screen app (black-translucent status bar): after the phone
 * turns from portrait to landscape, iOS can keep the page short by the
 * height of the portrait status bar, and an empty band shows at the bottom.
 * The screen size is right, so there the page takes its height from the
 * screen (`--app-height`). Other browsers and the native apps keep 100%.
 */
export function fixIosHomeScreenHeight(): void {
  if ((navigator as Navigator & { standalone?: boolean }).standalone !== true) return;
  const root = document.documentElement;
  const update = (): void => {
    const landscape = window.innerWidth > window.innerHeight;
    const full = landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
    const short = full - window.innerHeight;
    if (short > 0 && short <= MAX_HEIGHT_FIX) root.style.setProperty('--app-height', `${full}px`);
    else root.style.removeProperty('--app-height');
  };
  update();
  window.addEventListener('resize', update);
  // iOS gives the new size a moment after the turn.
  window.addEventListener('orientationchange', () => {
    for (const ms of [100, 400, 1000]) setTimeout(update, ms);
  });
}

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
