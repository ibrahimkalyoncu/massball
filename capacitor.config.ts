/// <reference types="@capgo/capacitor-updater" />
import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The native level of the app: raise it by 1 with each change of native code
 * (a new or updated Capacitor plugin, Info.plist, icons, the Capacitor
 * version). A live update (core/LiveUpdate) goes only to apps with this
 * level or higher: the deploy writes it as `minNative` into the manifest,
 * and the app reads its own value back from the updater plugin.
 */
const NATIVE_LEVEL = 1;

/**
 * The native apps (App Store and Google Play): Capacitor puts the web build
 * (dist/) into an iOS and an Android app. `npm run native:sync` builds the
 * web part and copies it into ios/ and android/.
 */
const config: CapacitorConfig = {
  appId: 'com.ibrahimkalyoncu.massquishy',
  appName: 'Massquishy',
  webDir: 'dist',
  // The arena color behind the web view while it loads.
  backgroundColor: '#1c1440',
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      launchFadeOutDuration: 200,
      backgroundColor: '#1c1440',
      showSpinner: false,
      // Android: crop instead of stretch on screens of another shape.
      androidScaleType: 'CENTER_CROP',
    },
    // Live updates of the web part (core/LiveUpdate), self-hosted. The game
    // decides when to check, download and switch. Nothing goes to Capgo's
    // cloud: no update or channel requests, no statistics.
    CapacitorUpdater: {
      autoUpdate: false,
      updateUrl: '',
      channelUrl: '',
      statsUrl: '',
      // The plugin gives this value back as the "builtin version": the app reads its native level from it.
      version: String(NATIVE_LEVEL),
      // The versions of the web bundles do not follow the native version: core/LiveUpdate compares them.
      builtinMinimum: false,
      // A new bundle must start the game (notifyAppReady) within 10 s, else the app goes back to the bundle before.
      appReadyTimeout: 10000,
    },
  },
};

export default config;
