/**
 * The multiplayer server (the Cloudflare Worker in server/, `npm run
 * server:deploy`). Empty: no online mode. The URL option ?server= replaces it
 * for one visit, for example ?server=http://localhost:8787 with
 * `npm run server:dev`.
 */
export const DEFAULT_SERVER = 'https://massquishy.halil-i-kalyoncu.workers.dev';

/** The server to use, or null for solo only. */
export function serverAddress(option: string | undefined): string | null {
  const raw = option ?? DEFAULT_SERVER;
  if (!raw || raw === 'off') return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null;
  } catch {
    return null;
  }
}
