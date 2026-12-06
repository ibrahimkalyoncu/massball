/**
 * Registers the service worker in production builds. It is skipped in
 * development, and browsers only allow it on HTTPS (or localhost).
 * The caller can run after the load event (the game starts asynchronously),
 * so it registers at once when the page is already loaded.
 */
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  const register = (): void => {
    try {
      navigator.serviceWorker.register('./sw.js').catch((err: unknown) => {
        console.warn('Service worker registration failed:', err);
      });
    } catch (err) {
      // Sandboxed frames can refuse access to the service worker API.
      console.warn('Service workers are not available here:', err);
    }
  };
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
}
