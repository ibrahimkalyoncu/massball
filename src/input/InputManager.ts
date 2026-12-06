import { KeyboardInput } from './KeyboardInput';
import { MobileControls, type AbilityAction } from './MobileControls';
import type { PlayerCommand } from './PlayerCommand';
import { TouchJoystick } from './TouchJoystick';

const ACTIONS: readonly AbilityAction[] = ['cutter', 'repulse', 'magnet'];

/**
 * Merges touch, keyboard and mouse input into the local player's command.
 * Priority for movement: touch joystick, then keys, then mouse.
 */
export class InputManager {
  readonly joystick: TouchJoystick;
  readonly controls: MobileControls;
  readonly keyboard: KeyboardInput;

  constructor(canvas: HTMLElement, joystickZone: HTMLElement, buttonRoot: HTMLElement) {
    this.joystick = new TouchJoystick(joystickZone);
    this.controls = new MobileControls(buttonRoot);
    this.keyboard = new KeyboardInput(canvas);
  }

  /**
   * Writes the current input into `cmd`.
   * `playerScreen` is the local player's position on screen (for mouse steering).
   */
  writeCommand(cmd: PlayerCommand, playerScreen: { x: number; y: number; radius: number } | null, viewShortSide: number): void {
    let mx = 0;
    let my = 0;
    const keys = this.keyboard.keyVector();
    if (this.joystick.active) {
      mx = this.joystick.x;
      my = this.joystick.y;
    } else if (keys) {
      mx = keys.x;
      my = keys.y;
    } else if (this.keyboard.mouseActive && playerScreen) {
      const dx = this.keyboard.mouseX - playerScreen.x;
      const dy = this.keyboard.mouseY - playerScreen.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      const dead = Math.max(4, playerScreen.radius * 0.3);
      if (d > dead) {
        const full = Math.max(60, viewShortSide * 0.22);
        const mag = Math.min(1, (d - dead) / full);
        mx = (dx / d) * mag;
        my = (dy / d) * mag;
      }
    }
    cmd.moveX = mx;
    cmd.moveY = my;
    cmd.boost = this.controls.boostHeld || this.keyboard.boostHeld;
    for (const action of ACTIONS) {
      // Both sources must be consumed, so do not short-circuit.
      const fromButtons = this.controls.consume(action);
      const fromKeys = this.keyboard.consume(action);
      if (fromButtons || fromKeys) cmd[action] = true;
    }
  }

  /** Drops held and queued input (pause, death, menu). */
  reset(): void {
    this.joystick.reset();
    this.controls.reset();
    this.keyboard.reset();
  }
}
