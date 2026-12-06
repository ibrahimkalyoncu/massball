/**
 * Registers the service worker in production builds. It is skipped in
 * development, and browsers only allow it on HTTPS (or localhost).
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    try {
      navigator.serviceWorker.register('./sw.js').catch((err: unknown) => {
        console.warn('Service worker registration failed:', err);
      });
    } catch (err) {
      // Sandboxed frames can refuse access to the service worker API.
      console.warn('Service workers are not available here:', err);
    }
  });
}
