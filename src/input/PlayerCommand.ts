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
  /** One-shot action. The simulation clears it after it reads it. */
  repulse: boolean;
}

export function createCommand(): PlayerCommand {
  return { moveX: 0, moveY: 0, boost: false, repulse: false };
}

export function clearOneShots(cmd: PlayerCommand): void {
  cmd.repulse = false;
}

/** No movement, no boost, no action (the player lets go of the controls). */
export function clearCommand(cmd: PlayerCommand): void {
  cmd.moveX = 0;
  cmd.moveY = 0;
  cmd.boost = false;
  cmd.repulse = false;
}
