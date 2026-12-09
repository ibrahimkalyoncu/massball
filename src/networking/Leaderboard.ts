/**
 * Leaderboards: the points of each player key (a random key per device,
 * core/Game) add up per week, month, year and for all time. The server
 * (server/index.ts) keeps them; only online lives count (the server scores
 * them itself). The periods are in UTC; a week starts on Monday (ISO week).
 */

/** GET `?period=week|month|year|all&key=<player key>`: a LeaderboardResponse. */
export const LEADERBOARD_PATH = '/leaderboard';

export const LEADERBOARD_PERIODS = ['week', 'month', 'year', 'all'] as const;
export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

/** Rows in a leaderboard response. */
export const LEADERBOARD_SIZE = 20;

export interface LeaderboardRow {
  name: string;
  points: number;
}

export interface LeaderboardResponse {
  period: LeaderboardPeriod;
  top: LeaderboardRow[];
  /** The rank and points of the asking key (null: no points in this period). */
  you: { rank: number; points: number } | null;
}

/** The storage keys of the periods that `date` is in, for example 'w2026-50', 'm2026-12', 'y2026', 'all'. */
export function periodKeys(date: Date): Record<LeaderboardPeriod, string> {
  const y = date.getUTCFullYear();
  const m = date.getUTCMonth() + 1;
  // ISO week: the week of the Thursday of this week.
  const day = (date.getUTCDay() + 6) % 7;
  const thursday = new Date(Date.UTC(y, date.getUTCMonth(), date.getUTCDate() - day + 3));
  const wy = thursday.getUTCFullYear();
  const week = Math.floor((thursday.getTime() - Date.UTC(wy, 0, 1)) / 86_400_000 / 7) + 1;
  return {
    week: `w${wy}-${String(week).padStart(2, '0')}`,
    month: `m${y}-${String(m).padStart(2, '0')}`,
    year: `y${y}`,
    all: 'all',
  };
}

export function isPeriod(v: unknown): v is LeaderboardPeriod {
  return typeof v === 'string' && (LEADERBOARD_PERIODS as readonly string[]).includes(v);
}

/** Fetches a leaderboard from the server at `base`; null when it is not reachable. */
export async function fetchLeaderboard(base: string, period: LeaderboardPeriod, key: string): Promise<LeaderboardResponse | null> {
  try {
    const url = new URL(LEADERBOARD_PATH, base);
    url.searchParams.set('period', period);
    if (key) url.searchParams.set('key', key);
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as Partial<LeaderboardResponse>;
    if (!Array.isArray(body.top)) return null;
    const top = body.top
      .filter((r): r is LeaderboardRow => typeof r?.name === 'string' && typeof r.points === 'number')
      .map((r) => ({ name: r.name, points: r.points }));
    const you = body.you && typeof body.you.rank === 'number' && typeof body.you.points === 'number' ? body.you : null;
    return { period, top, you };
  } catch {
    return null;
  }
}
