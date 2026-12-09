import { KeyboardInput } from './KeyboardInput';
import { MobileControls, type AbilityAction } from './MobileControls';
import type { PlayerCommand } from './PlayerCommand';
import type { Steering } from './Steering';
import { TouchJoystick } from './TouchJoystick';
import { TouchSwipe } from './TouchSwipe';

const ACTIONS: readonly AbilityAction[] = ['repulse'];

/**
 * Merges touch, keyboard and mouse input into the local player's command.
 * Priority for movement: a finger that steers (joystick or swipe), then keys,
 * then the direction that a swipe keeps after the finger lifted, then mouse.
 *
 * Touch steering is the joystick or swipe (`setSteering`). With swipe, the
 * joystick zone covers the whole screen but lets touches go through to the
 * arena; it only shows the swipe dot.
 */
export class InputManager {
  readonly joystick: TouchJoystick;
  readonly swipe: TouchSwipe;
  readonly controls: MobileControls;
  readonly keyboard: KeyboardInput;
  private readonly joystickZone: HTMLElement;

  constructor(canvas: HTMLElement, joystickZone: HTMLElement, buttonRoot: HTMLElement) {
    this.joystickZone = joystickZone;
    this.joystick = new TouchJoystick(joystickZone);
    this.swipe = new TouchSwipe(canvas, joystickZone);
    this.controls = new MobileControls(buttonRoot);
    this.keyboard = new KeyboardInput(canvas);
  }

  /** Joystick or swipe steering on a touch screen. */
  setSteering(steering: Steering): void {
    const swipe = steering === 'swipe';
    this.joystick.reset();
    this.swipe.reset();
    this.swipe.enabled = swipe;
    this.joystickZone.classList.toggle('swipe', swipe);
  }

  /**
   * Writes the current input into `cmd`.
   * `playerScreen` is the local player's position on screen (for mouse steering).
   */
  writeCommand(cmd: PlayerCommand, playerScreen: { x: number; y: number; radius: number } | null, viewShortSide: number): void {
    let mx = 0;
    let my = 0;
    const keys = this.keyboard.keyVector();
    const swipe = this.swipe;
    if (this.joystick.active) {
      mx = this.joystick.x;
      my = this.joystick.y;
    } else if (swipe.active || (swipe.steering && !keys)) {
      mx = swipe.x;
      my = swipe.y;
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

  /** Drops held and queued input (pause, death, menu). A swipe also forgets its direction. */
  reset(): void {
    this.joystick.reset();
    this.swipe.reset();
    this.controls.reset();
    this.keyboard.reset();
  }
}
