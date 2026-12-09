import type { AbilityAction } from './MobileControls';

const KEY_ACTIONS: Record<string, AbilityAction> = {
  KeyE: 'repulse',
  KeyK: 'repulse',
};

const MOVE_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
/** Pixels the mouse must move to steer again after a movement key. */
const MOUSE_WAKE = 12;

/**
 * Desktop input: WASD / arrow keys, mouse steering (the player moves toward
 * the pointer), hold Space / Shift / left mouse button to boost, and E or the
 * right mouse button for Push.
 */
export class KeyboardInput {
  private readonly keys = new Set<string>();
  private readonly queued = new Set<AbilityAction>();
  private mouseBoost = false;
  mouseX = 0;
  mouseY = 0;
  /**
   * True after the mouse moved over the game. A movement key turns it off:
   * then the keys steer until the mouse moves again (more than
   * MOUSE_WAKE px), so a resting pointer does not pull the player.
   */
  mouseActive = false;
  private anchorX = 0;
  private anchorY = 0;

  constructor(canvas: HTMLElement) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.reset());
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      if (!this.mouseActive && Math.hypot(e.clientX - this.anchorX, e.clientY - this.anchorY) < MOUSE_WAKE) return;
      this.mouseActive = true;
    });
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse') return;
      this.mouseX = e.clientX;
      this.mouseY = e.clientY;
      this.mouseActive = true;
      if (e.button === 0) this.mouseBoost = true;
      if (e.button === 2) this.queued.add('repulse');
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse' && e.button === 0) this.mouseBoost = false;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private typing(): boolean {
    const el = document.activeElement;
    return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (this.typing()) return;
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
    this.keys.add(e.code);
    if (MOVE_KEYS.has(e.code)) {
      // The keys steer now; the mouse only takes over when it moves again.
      this.mouseActive = false;
      this.anchorX = this.mouseX;
      this.anchorY = this.mouseY;
    }
    const action = KEY_ACTIONS[e.code];
    if (action && !e.repeat) this.queued.add(action);
  };

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  /** Movement from the keys, or null when no movement key is held. */
  keyVector(): { x: number; y: number } | null {
    const k = this.keys;
    let x = 0;
    let y = 0;
    if (k.has('KeyA') || k.has('ArrowLeft')) x -= 1;
    if (k.has('KeyD') || k.has('ArrowRight')) x += 1;
    if (k.has('KeyW') || k.has('ArrowUp')) y -= 1;
    if (k.has('KeyS') || k.has('ArrowDown')) y += 1;
    if (x === 0 && y === 0) return null;
    const len = Math.sqrt(x * x + y * y);
    return { x: x / len, y: y / len };
  }

  get boostHeld(): boolean {
    return this.mouseBoost || this.keys.has('Space') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  consume(action: AbilityAction): boolean {
    return this.queued.delete(action);
  }

  isDown(code: string): boolean {
    return this.keys.has(code);
  }

  reset(): void {
    this.keys.clear();
    this.queued.clear();
    this.mouseBoost = false;
  }
}
