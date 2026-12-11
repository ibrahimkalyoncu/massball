import './style.css';
import { Game } from './core/Game';
import { APP_STORE_URL, watchForAppUpdate } from './core/AppUpdate';
import { LiveUpdater } from './core/LiveUpdate';
import { fixIosHomeScreenHeight, isNativeApp } from './core/Platform';
import { readUrlOptions } from './core/UrlOptions';
import { registerServiceWorker } from './pwa/registerSW';
import { getLang, t } from './ui/i18n';
import { showUpdateScreen } from './ui/UpdateScreen';

/** True for a touch in a menu panel that is too tall for the screen: that panel can scroll. */
function inScrollablePanel(target: EventTarget | null): boolean {
  const panel = target instanceof Element ? target.closest('.panel') : null;
  return panel !== null && panel.scrollHeight > panel.clientHeight;
}

/** Stops page scrolling, pinch zoom, double-tap zoom and the iOS callout. */
function preventBrowserGestures(): void {
  const block = (e: Event): void => e.preventDefault();
  document.addEventListener('gesturestart', block);
  document.addEventListener('gesturechange', block);
  document.addEventListener('dblclick', block, { passive: false });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!(e.target instanceof HTMLInputElement) && !inScrollablePanel(e.target)) e.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
}

/** The text of the page outside the game (index.html), in the language of the game. */
function translatePage(): void {
  document.documentElement.lang = getLang();
  const rotate = document.querySelector('#rotate p');
  if (rotate) rotate.textContent = t('rotate');
}

async function main(): Promise<void> {
  translatePage();
  preventBrowserGestures();
  fixIosHomeScreenHeight();
  const root = document.getElementById('app');
  if (!root) throw new Error('#app is missing');
  // iOS app: a newer web bundle replaces this one before the start screen (the page reloads).
  const updates = await LiveUpdater.create(root);
  if (updates && (await updates.atLaunch())) return;
  const options = readUrlOptions(window.location.search);
  const game = new Game(root, options);
  try {
    await game.init();
    // This bundle started the game: no rollback to the bundle before it.
    updates?.confirmStart();
    if (updates) game.setLiveUpdates(updates);
  } catch (err) {
    console.error(err);
    root.innerHTML = '<div class="fatal">Massquishy could not start: WebGL may be unavailable on this device.</div>';
  }
  // The native apps carry their files inside: no offline cache needed.
  if (!isNativeApp) registerServiceWorker();
  // An iOS app older than the App Store release cannot be played.
  watchForAppUpdate((release) => showUpdateScreen(root, release.url));
  if (options.updateScreen) showUpdateScreen(root, APP_STORE_URL);
}

void main();
