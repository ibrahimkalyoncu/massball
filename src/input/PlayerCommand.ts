/**
 * What a player wants to do in the next simulation tick.
 * Human input, bots and (later) network messages all produce this same shape,
 * so the simulation does not know or care who controls a player.
 */
export interface PlayerCommand {
  /** Movement direction. Length 0..1 sets the thrust. */
  moveX: number;
  moveY: number;
  /** Held: boost is active while true. */
  boost: boolean;
  /** One-shot actions. The simulation clears them after it reads them. */
  cutter: boolean;
  repulse: boolean;
  magnet: boolean;
}

export function createCommand(): PlayerCommand {
  return { moveX: 0, moveY: 0, boost: false, cutter: false, repulse: false, magnet: false };
}

export function clearOneShots(cmd: PlayerCommand): void {
  cmd.cutter = false;
  cmd.repulse = false;
  cmd.magnet = false;
}
