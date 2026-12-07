import { DurableObject } from 'cloudflare:workers';
import { createConfig } from '../src/core/GameConfig';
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
      this.room = new Room(cfg);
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
    if (url.pathname === STATUS_PATH) {
      if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });
      const status = await env.ROOMS.getByName('main').status();
      return Response.json(status, { headers: CORS });
    }
    if (url.pathname === '/') return new Response('Massquishy game server', { headers: CORS });
    return new Response('Not found', { status: 404, headers: CORS });
  },
} satisfies ExportedHandler<Env>;
