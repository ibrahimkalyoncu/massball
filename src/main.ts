import './style.css';
import { Game } from './core/Game';
import { isNativeApp } from './core/Platform';
import { readUrlOptions } from './core/UrlOptions';
import { registerServiceWorker } from './pwa/registerSW';

/** Stops page scrolling, pinch zoom, double-tap zoom and the iOS callout. */
function preventBrowserGestures(): void {
  const block = (e: Event): void => e.preventDefault();
  document.addEventListener('gesturestart', block);
  document.addEventListener('gesturechange', block);
  document.addEventListener('dblclick', block, { passive: false });
  document.addEventListener(
    'touchmove',
    (e) => {
      if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
    },
    { passive: false },
  );
  document.addEventListener('contextmenu', (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });
}

async function main(): Promise<void> {
  preventBrowserGestures();
  const root = document.getElementById('app');
  if (!root) throw new Error('#app is missing');
  const game = new Game(root, readUrlOptions(window.location.search));
  try {
    await game.init();
  } catch (err) {
    console.error(err);
    root.innerHTML = '<div class="fatal">Massquishy could not start: WebGL may be unavailable on this device.</div>';
  }
  // The native apps carry their files inside: no offline cache needed.
  if (!isNativeApp) registerServiceWorker();
}

void main();
