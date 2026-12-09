/** Length of the leash between the finger and the anchor (CSS px). */
export const SWIPE_LEASH = 32;
/** The finger must be this far from the anchor (CSS px) to set a new direction. */
export const SWIPE_DEAD_ZONE = 10;

/**
 * Swipe steering ("snake game" control), the math only (no DOM).
 *
 * An invisible anchor trails the finger on a leash. The direction is the
 * line from the anchor to the finger, always at full strength (length 1):
 * - At a touch, the anchor goes to the finger. The direction does not change
 *   until the finger is `deadZone` from the anchor. So a new touch starts
 *   with the last direction, and a tap does not change it.
 * - While the finger is in the leash, the anchor does not move. When the
 *   finger stops, the direction stays.
 * - When the finger goes past the leash, it pulls the anchor behind it. A
 *   long drag that curves makes a smooth turn.
 * - When the finger is nearer to the anchor than `deadZone` (for example
 *   when it goes back across the anchor), the last direction stays.
 * - When the finger lifts, the direction stays: the player keeps going.
 *
 * Only `reset` sets the direction back to zero.
 */
export class SwipeSteer {
  /** Direction: length 1, or 0 before the first swipe. */
  x = 0;
  y = 0;
  private ax = 0;
  private ay = 0;
  private down = false;

  /** `deadZone` must be smaller than `leash`. */
  constructor(
    readonly leash = SWIPE_LEASH,
    readonly deadZone = SWIPE_DEAD_ZONE,
  ) {}

  /** True while a finger is down. */
  get touching(): boolean {
    return this.down;
  }

  /** True when there is a direction (also after the finger lifted). */
  get steering(): boolean {
    return this.x !== 0 || this.y !== 0;
  }

  /** The anchor (screen position). */
  get anchorX(): number {
    return this.ax;
  }

  get anchorY(): number {
    return this.ay;
  }

  /** A finger touches the screen at (px, py). */
  press(px: number, py: number): void {
    this.down = true;
    this.ax = px;
    this.ay = py;
  }

  /** The finger moved to (px, py). */
  move(px: number, py: number): void {
    if (!this.down) return;
    const dx = px - this.ax;
    const dy = py - this.ay;
    const len = Math.sqrt(dx * dx + dy * dy);
    if (len > this.leash) {
      // The anchor moves along the line to the finger: the direction is the same before and after.
      const pull = (len - this.leash) / len;
      this.ax += dx * pull;
      this.ay += dy * pull;
    }
    if (len < this.deadZone) return;
    this.x = dx / len;
    this.y = dy / len;
  }

  /** The finger lifted. The direction stays. */
  release(): void {
    this.down = false;
  }

  /** No finger and no direction (pause, death, a new game). */
  reset(): void {
    this.down = false;
    this.x = 0;
    this.y = 0;
  }
}
