/**
 * Fixed-timestep loop: the simulation runs at a fixed rate (30 Hz) and the
 * renderer runs at the display rate (up to `maxFps`) with an interpolation
 * factor `alpha` between the last two simulation states.
 */
export class GameLoop {
  /**
   * Frame limit (0 = the display rate). A 120 Hz phone screen would draw
   * twice as many frames as needed and get hot; the game sets 60 while
   * playing and 30 behind the menus.
   */
  maxFps = 0;
  private running = false;
  private last = 0;
  /** Start of the current frame slot of the limit. */
  private slot = 0;
  private accumulator = 0;
  private rafId = 0;
  private readonly step: number;

  constructor(
    tickRate: number,
    private readonly maxSteps: number,
    private readonly onTick: (dt: number) => void,
    private readonly onRender: (alpha: number, frameDt: number) => void,
  ) {
    this.step = 1 / tickRate;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.slot = this.last - 1000;
    this.accumulator = 0;
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.running = false;
    cancelAnimationFrame(this.rafId);
  }

  get isRunning(): boolean {
    return this.running;
  }

  private readonly frame = (now: number): void => {
    if (!this.running) return;
    this.rafId = requestAnimationFrame(this.frame);
    if (this.maxFps > 0) {
      const interval = 1000 / this.maxFps;
      const elapsed = now - this.slot;
      // Too early for the limit: skip this display frame (3 ms of tolerance for timing jitter).
      if (elapsed < interval - 3) return;
      // Keep the rhythm: a late frame moves the next slot a little earlier (90 Hz gives 60 fps).
      this.slot = now - Math.max(0, Math.min(interval * 0.5, elapsed - interval));
    }
    // Clamp long frames (tab switch, debugger) so the game does not jump.
    const frameDt = Math.min(0.25, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= this.step && steps < this.maxSteps) {
      this.onTick(this.step);
      this.accumulator -= this.step;
      steps++;
    }
    if (steps >= this.maxSteps && this.accumulator > this.step) {
      // Too slow to keep up: drop the backlog instead of spiraling.
      this.accumulator = this.step * 0.5;
    }
    this.onRender(this.accumulator / this.step, frameDt);
  };
}
