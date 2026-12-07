import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { clearOneShots, type PlayerCommand } from '../input/PlayerCommand';

/**
 * Offline transport: the simulation runs in this browser tab (solo arena and
 * tutorial). Online play uses OnlineSession instead.
 */
export class LocalTransport {
  constructor(private readonly world: World) {}

  join(name: string): Player {
    return this.world.spawnPlayer(name, false);
  }

  /** Copies the local input into the player's command. */
  sendCommand(playerId: number, cmd: PlayerCommand): void {
    const p = this.world.getPlayer(playerId);
    if (!p || p.command === cmd) return;
    p.command.moveX = cmd.moveX;
    p.command.moveY = cmd.moveY;
    p.command.boost = cmd.boost;
    p.command.repulse ||= cmd.repulse;
    clearOneShots(cmd);
  }

  step(): void {
    this.world.step();
  }
}
