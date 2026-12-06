/**
 * Fixed-timestep loop: the simulation runs at a fixed rate (30 Hz) and the
 * renderer runs at the display rate with an interpolation factor `alpha`
 * between the last two simulation states.
 */
export class GameLoop {
  private running = false;
  private last = 0;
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
