import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { clearOneShots, type PlayerCommand } from '../input/PlayerCommand';
import { encodeInput, PROTOCOL_VERSION, type ClientMessage, type ServerMessage } from './GameProtocol';

/**
 * Offline transport: the authoritative simulation runs in this browser tab.
 * The game talks to the simulation only through join / sendCommand / step,
 * which is the same boundary a network client will have.
 */
export class LocalTransport {
  constructor(private readonly world: World) {}

  join(name: string): Player {
    return this.world.spawnPlayer(name, false);
  }

  /** Copies the local input into the player's command (a network client would send it). */
  sendCommand(playerId: number, cmd: PlayerCommand): void {
    const p = this.world.getPlayer(playerId);
    if (!p || p.command === cmd) return;
    p.command.moveX = cmd.moveX;
    p.command.moveY = cmd.moveY;
    p.command.boost = cmd.boost;
    p.command.cutter ||= cmd.cutter;
    p.command.repulse ||= cmd.repulse;
    p.command.magnet ||= cmd.magnet;
    clearOneShots(cmd);
  }

  step(): void {
    this.world.step();
  }
}

/**
 * WebSocket client for the planned authoritative server. It is not used by
 * the offline game and no server exists yet; it shows the intended flow:
 * join, send inputs every tick, receive snapshots and events.
 */
export class NetworkClient {
  private socket: WebSocket | null = null;
  private seq = 0;
  onMessage: ((msg: ServerMessage) => void) | null = null;
  onClose: (() => void) | null = null;

  connect(url: string, name: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new WebSocket(url);
      this.socket = socket;
      socket.addEventListener('open', () => {
        this.send({ t: 'join', v: PROTOCOL_VERSION, name });
        resolve();
      });
      socket.addEventListener('error', () => reject(new Error(`WebSocket error: ${url}`)));
      socket.addEventListener('close', () => this.onClose?.());
      socket.addEventListener('message', (e) => {
        if (typeof e.data !== 'string') return;
        try {
          this.onMessage?.(JSON.parse(e.data) as ServerMessage);
        } catch {
          // Ignore malformed messages.
        }
      });
    });
  }

  sendInput(cmd: PlayerCommand): void {
    this.send(encodeInput(cmd, ++this.seq));
    clearOneShots(cmd);
  }

  close(): void {
    this.socket?.close();
    this.socket = null;
  }

  private send(msg: ClientMessage): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(msg));
  }
}
