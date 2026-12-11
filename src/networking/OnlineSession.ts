import type { GameConfig } from '../core/GameConfig';
import { isNativeApp } from '../core/Platform';
import { clearOneShots, type PlayerCommand } from '../input/PlayerCommand';
import {
  Buttons,
  CloseCode,
  decodeSnapshot,
  encodeText,
  moveStep,
  PROTOCOL_VERSION,
  ROOM_PATH,
  STATUS_PATH,
  type ClientMessage,
  type ServerTextMessage,
  type WelcomeMessage,
} from './Protocol';
import { RemoteWorld } from './RemoteWorld';
import { t } from '../ui/i18n';

/** Why a connection failed or ended, in words for the player. */
export class ConnectionError extends Error {
  /** True when the server speaks a newer protocol: the iOS app can first try a live update (core/LiveUpdate). */
  readonly newVersion: boolean;

  constructor(message: string, newVersion = false) {
    super(message);
    this.newVersion = newVersion;
  }
}

/** Input goes out at most this often, and at least this often (it keeps the server awake). */
const MIN_INPUT_INTERVAL = 0.06;
const MAX_INPUT_INTERVAL = 0.25;

/** http(s)://host → ws(s)://host + path. */
function socketUrl(base: string, path: string): string {
  const url = new URL(path, base);
  url.protocol = url.protocol === 'https:' ? 'wss:' : url.protocol === 'http:' ? 'ws:' : url.protocol;
  return url.toString();
}

/** The text for a server that speaks a newer protocol: a page reloads, an app must update. */
function newVersionText(): string {
  return isNativeApp ? t('err.update') : t('err.version');
}

/** Humans in the online room, or null when the server does not answer. */
export async function fetchOnlineCount(base: string): Promise<number | null> {
  try {
    const res = await fetch(new URL(STATUS_PATH, base), { cache: 'no-store' });
    if (!res.ok) return null;
    const body = (await res.json()) as { players?: unknown };
    return typeof body.players === 'number' ? body.players : null;
  } catch {
    return null;
  }
}

/**
 * A connection to the online room: it sends the hello, the join and the
 * input, and feeds the server's messages into a RemoteWorld.
 */
export class OnlineSession {
  readonly remote: RemoteWorld;
  readonly levels: boolean;
  private readonly socket: WebSocket;
  private readonly step: number;
  private seq = 0;
  private sinceInput = Infinity;
  private lastMx = 0;
  private lastMy = 0;
  private lastButtons = 0;
  private closed = false;
  /** The connection ended: `reason` in words for the player; `newVersion` when the server speaks a newer protocol. */
  onClose: ((reason: string, newVersion: boolean) => void) | null = null;

  private constructor(socket: WebSocket, welcome: WelcomeMessage, cfg: GameConfig) {
    this.socket = socket;
    this.levels = welcome.levels;
    this.step = moveStep(welcome.width, welcome.height);
    this.remote = new RemoteWorld(cfg, welcome.tickRate, welcome.snapshotEvery);
  }

  /** Opens the socket and waits for the welcome. Rejects with a ConnectionError. */
  static connect(base: string, cfg: GameConfig, aspect: number, timeoutMs = 8000): Promise<OnlineSession> {
    return new Promise((resolve, reject) => {
      let socket: WebSocket;
      try {
        socket = new WebSocket(socketUrl(base, ROOM_PATH));
      } catch {
        reject(new ConnectionError(t('err.address')));
        return;
      }
      socket.binaryType = 'arraybuffer';
      let session: OnlineSession | null = null;
      // Messages that arrive before the session exists (none are expected).
      const early: (string | ArrayBuffer)[] = [];
      const fail = (text: string, newVersion = false): void => {
        clearTimeout(timer);
        socket.close();
        reject(new ConnectionError(text, newVersion));
      };
      const timer = setTimeout(() => fail(t('err.noAnswer')), timeoutMs);
      socket.addEventListener('open', () => {
        socket.send(encodeText({ t: 'hello', v: PROTOCOL_VERSION, aspect }));
      });
      socket.addEventListener('message', (e: MessageEvent) => {
        const data = e.data as string | ArrayBuffer;
        if (session) {
          session.receive(data);
          return;
        }
        if (typeof data !== 'string') {
          early.push(data);
          return;
        }
        const msg = parse(data);
        if (msg?.t !== 'welcome') {
          early.push(data);
          return;
        }
        clearTimeout(timer);
        session = new OnlineSession(socket, msg, cfg);
        for (const m of early) session.receive(m);
        resolve(session);
      });
      socket.addEventListener('close', (e: CloseEvent) => {
        if (session) {
          session.handleClose(e.code, e.reason);
          return;
        }
        if (e.code === CloseCode.Version) fail(newVersionText(), true);
        else fail(e.reason || t('err.unreachable'));
      });
    });
  }

  join(name: string, key: string): void {
    this.send({ t: 'join', name, key });
  }

  sendView(aspect: number): void {
    this.send({ t: 'view', aspect: Math.round(aspect * 100) / 100 });
  }

  /**
   * Sends the input when it changed (at most every 60 ms) and at least every
   * 250 ms. Push is never dropped.
   */
  sendInput(cmd: PlayerCommand, dt: number): void {
    this.sinceInput += dt;
    const mx = Math.round(cmd.moveX * 100) / 100;
    const my = Math.round(cmd.moveY * 100) / 100;
    const buttons = (cmd.boost ? Buttons.Boost : 0) | (cmd.repulse ? Buttons.Repulse : 0);
    const changed = mx !== this.lastMx || my !== this.lastMy || buttons !== this.lastButtons;
    const due = this.sinceInput >= MAX_INPUT_INTERVAL || (changed && this.sinceInput >= MIN_INPUT_INTERVAL) || cmd.repulse;
    if (!due) return;
    this.send({ t: 'input', seq: ++this.seq, mx, my, b: buttons });
    this.sinceInput = 0;
    this.lastMx = mx;
    this.lastMy = my;
    this.lastButtons = buttons;
    clearOneShots(cmd);
  }

  update(frameDt: number): void {
    this.remote.update(frameDt);
  }

  close(): void {
    this.closed = true;
    this.socket.close(1000, 'Bye');
  }

  private send(msg: ClientMessage): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(encodeText(msg));
  }

  private receive(data: string | ArrayBuffer): void {
    if (typeof data !== 'string') {
      try {
        this.remote.addSnapshot(decodeSnapshot(data, this.step));
      } catch {
        // Ignore a malformed snapshot.
      }
      return;
    }
    const msg = parse(data);
    if (!msg) return;
    switch (msg.t) {
      case 'players':
        this.remote.addPlayers(msg.list);
        break;
      case 'events':
        this.remote.addEvents(msg.list);
        break;
      case 'died':
        this.remote.addDeath(msg.tick, msg.killerId, msg.info);
        break;
      case 'scores':
        this.remote.setScores(msg.king, msg.list, msg.match, msg.end);
        break;
      default:
        break;
    }
  }

  private handleClose(code: number, reason: string): void {
    if (this.closed) return;
    this.closed = true;
    const text =
      code === CloseCode.Version
        ? newVersionText()
        : code === CloseCode.Full
          ? t('err.full')
          : reason || t('err.lost');
    this.onClose?.(text, code === CloseCode.Version);
  }
}

function parse(data: string): ServerTextMessage | null {
  try {
    const msg = JSON.parse(data) as ServerTextMessage;
    return msg && typeof msg === 'object' ? msg : null;
  } catch {
    return null;
  }
}
