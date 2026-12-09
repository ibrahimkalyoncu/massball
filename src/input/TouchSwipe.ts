import { SwipeSteer } from './SwipeSteer';

/**
 * Swipe steering on a touch screen (the "Swipe" choice of the Controls
 * switch). A finger anywhere on the arena steers; SwipeSteer has the rules.
 * A touch that starts on the Boost or Push button does not get to the arena,
 * so it does not steer. Only the first finger on the arena steers; the other
 * fingers are free for the buttons. The mouse does not use it.
 *
 * There is no ring. While the finger is down, a faint dot shows the anchor:
 * the slime goes in the direction from the dot to the finger.
 */
export class TouchSwipe {
  readonly steer = new SwipeSteer();
  /** Off (joystick steering): touches do nothing. */
  enabled = false;
  private pointerId: number | null = null;
  private readonly dot: HTMLElement;
  private layerLeft = 0;
  private layerTop = 0;

  /** `surface` gets the touches; `layer` shows the dot. */
  constructor(
    private readonly surface: HTMLElement,
    private readonly layer: HTMLElement,
  ) {
    this.dot = document.createElement('div');
    this.dot.className = 'swipe-dot';
    layer.appendChild(this.dot);

    surface.addEventListener('pointerdown', this.onDown);
    surface.addEventListener('pointermove', this.onMove);
    surface.addEventListener('pointerup', this.onUp);
    surface.addEventListener('pointercancel', this.onUp);
    surface.addEventListener('lostpointercapture', this.onUp);
  }

  /** True while the steering finger is down. */
  get active(): boolean {
    return this.pointerId !== null;
  }

  /** True when there is a direction, also after the finger lifted. */
  get steering(): boolean {
    return this.steer.steering;
  }

  /** Direction with length 1, or 0 before the first swipe. */
  get x(): number {
    return this.steer.x;
  }

  get y(): number {
    return this.steer.y;
  }

  /** Releases the finger and forgets the direction (for example when the game pauses). */
  reset(): void {
    this.pointerId = null;
    this.steer.reset();
    this.dot.classList.remove('visible');
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (!this.enabled || e.pointerType === 'mouse' || this.pointerId !== null) return;
    e.preventDefault();
    this.pointerId = e.pointerId;
    this.surface.setPointerCapture(e.pointerId);
    const rect = this.layer.getBoundingClientRect();
    this.layerLeft = rect.left;
    this.layerTop = rect.top;
    this.steer.press(e.clientX, e.clientY);
    this.placeDot();
    this.dot.classList.add('visible');
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    e.preventDefault();
    this.steer.move(e.clientX, e.clientY);
    this.placeDot();
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.pointerId = null;
    this.steer.release();
    this.dot.classList.remove('visible');
  };

  private placeDot(): void {
    const x = this.steer.anchorX - this.layerLeft;
    const y = this.steer.anchorY - this.layerTop;
    this.dot.style.transform = `translate(${x}px, ${y}px)`;
  }
}
