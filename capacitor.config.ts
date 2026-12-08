import type { CapacitorConfig } from '@capacitor/cli';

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
  },
};

export default config;
