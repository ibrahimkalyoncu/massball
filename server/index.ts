import { DurableObject } from 'cloudflare:workers';
import { createConfig } from '../src/core/GameConfig';
import { isPeriod, LEADERBOARD_PATH, LEADERBOARD_SIZE, periodKeys, type LeaderboardPeriod, type LeaderboardResponse } from '../src/networking/Leaderboard';
import { ROOM_PATH, STATUS_PATH } from '../src/networking/Protocol';
import { Room, type RoomClient } from '../src/networking/Room';

/**
 * Massquishy multiplayer server: a Cloudflare Worker and one Durable Object
 * per room (only "main" for now). The Durable Object keeps the WebSockets
 * and runs the authoritative simulation (networking/Room) at 30 Hz while at
 * least one client is connected. With no clients the loop stops, and
 * Cloudflare can evict the object; the next visitor gets a new arena.
 */
export interface Env {
  ROOMS: DurableObjectNamespace<GameRoom>;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };

export class GameRoom extends DurableObject<Env> {
  private room: Room | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private last = 0;
  private acc = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Leaderboards: the points of each player key per period (networking/Leaderboard).
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS points (period TEXT NOT NULL, key TEXT NOT NULL, name TEXT NOT NULL, points INTEGER NOT NULL, PRIMARY KEY (period, key))',
    );
    ctx.storage.sql.exec('CREATE INDEX IF NOT EXISTS points_rank ON points (period, points DESC)');
  }

  /** Adds the points of one life to the week, month, year and all-time rows of `key`. */
  private addPoints(key: string, name: string, points: number): void {
    const sql = this.ctx.storage.sql;
    for (const period of Object.values(periodKeys(new Date()))) {
      sql.exec(
        'INSERT INTO points (period, key, name, points) VALUES (?, ?, ?, ?) ON CONFLICT (period, key) DO UPDATE SET points = points + excluded.points, name = excluded.name',
        period,
        key,
        name,
        Math.round(points),
      );
    }
  }

  /** The top of a leaderboard, and the rank and points of `key`. */
  async leaderboard(period: LeaderboardPeriod, key: string): Promise<LeaderboardResponse> {
    const sql = this.ctx.storage.sql;
    const id = periodKeys(new Date())[period];
    const top = sql
      .exec<{ name: string; points: number }>('SELECT name, points FROM points WHERE period = ? ORDER BY points DESC LIMIT ?', id, LEADERBOARD_SIZE)
      .toArray()
      .map((r) => ({ name: r.name, points: r.points }));
    let you: LeaderboardResponse['you'] = null;
    if (key) {
      const own = sql.exec<{ points: number }>('SELECT points FROM points WHERE period = ? AND key = ?', id, key).toArray()[0];
      if (own) {
        const above = sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM points WHERE period = ? AND points > ?', id, own.points).one().n;
        you = { rank: above + 1, points: own.points };
      }
    }
    return { period, top, you };
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected a WebSocket', { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const socket = pair[1];
    socket.accept();
    const room = this.ensureRoom();
    const conn = room.connect({
      send: (data) => {
        try {
          socket.send(data);
        } catch {
          // The socket is closing: the close event cleans up.
        }
      },
      close: (code, reason) => {
        try {
          socket.close(code, reason);
        } catch {
          // Already closed.
        }
      },
    });
    if (conn) this.attach(room, conn, socket);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** The number of humans in the arena (start screen). */
  async status(): Promise<{ players: number }> {
    return { players: this.room?.humanCount ?? 0 };
  }

  private attach(room: Room, conn: RoomClient, socket: WebSocket): void {
    let open = true;
    const done = (): void => {
      if (!open) return;
      open = false;
      room.disconnect(conn);
      if (room.clientCount === 0) this.stop();
    };
    socket.addEventListener('message', (e) => {
      if (typeof e.data === 'string') room.message(conn, e.data);
    });
    socket.addEventListener('close', done);
    socket.addEventListener('error', done);
    this.start();
  }

  private ensureRoom(): Room {
    if (!this.room) {
      const cfg = createConfig();
      cfg.world.seed = (Date.now() & 0x7fffffff) >>> 0;
      this.room = new Room(cfg, { onPoints: (key, name, points) => this.addPoints(key, name, points) });
    }
    return this.room;
  }

  private start(): void {
    if (this.timer || !this.room) return;
    const room = this.room;
    const stepMs = 1000 / room.world.config.simulation.tickRate;
    this.last = Date.now();
    this.acc = 0;
    this.timer = setInterval(() => {
      const now = Date.now();
      // A long pause (the object was busy or slept) does not replay the backlog.
      this.acc += Math.min(250, Math.max(0, now - this.last));
      this.last = now;
      let steps = 0;
      while (this.acc >= stepMs && steps < 4) {
        room.tick();
        this.acc -= stepMs;
        steps++;
      }
      if (steps >= 4) this.acc = 0;
    }, Math.floor(stepMs));
  }

  private stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === ROOM_PATH) return env.ROOMS.getByName('main').fetch(request);
    if (url.pathname === LEADERBOARD_PATH) {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      const period = url.searchParams.get('period');
      const key = url.searchParams.get('key') ?? '';
      const board = await env.ROOMS.getByName('main').leaderboard(isPeriod(period) ? period : 'week', /^[A-Za-z0-9-]{8,64}$/.test(key) ? key : '');
      return Response.json(board, { headers: CORS });
    }
    if (url.pathname === STATUS_PATH) {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      const status = await env.ROOMS.getByName('main').status();
      return Response.json(status, { headers: CORS });
    }
    if (url.pathname === '/') return new Response('Massquishy game server', { headers: CORS });
    return new Response('Not found', { status: 404, headers: CORS });
  },
} satisfies ExportedHandler<Env>;
