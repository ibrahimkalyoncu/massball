/**
 * Floating 360° joystick for the left thumb. It appears where the thumb
 * touches the zone and follows the thumb if it moves past the edge, so the
 * stick never "runs out". Only one pointer controls it; other touches
 * (the right thumb) are free for the buttons.
 */
export class TouchJoystick {
  /** Direction with length 0..1. */
  x = 0;
  y = 0;
  private pointerId: number | null = null;
  private originX = 0;
  private originY = 0;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;

  constructor(
    private readonly zone: HTMLElement,
    private readonly maxRadius = 58,
    private readonly deadZone = 0.08,
  ) {
    this.base = document.createElement('div');
    this.base.className = 'joy-base';
    this.knob = document.createElement('div');
    this.knob.className = 'joy-knob';
    this.base.appendChild(this.knob);
    zone.appendChild(this.base);

    zone.addEventListener('pointerdown', this.onDown);
    zone.addEventListener('pointermove', this.onMove);
    zone.addEventListener('pointerup', this.onUp);
    zone.addEventListener('pointercancel', this.onUp);
    zone.addEventListener('lostpointercapture', this.onUp);
  }

  get active(): boolean {
    return this.pointerId !== null;
  }

  /** Releases the stick (for example when the game pauses). */
  reset(): void {
    this.pointerId = null;
    this.x = 0;
    this.y = 0;
    this.base.classList.remove('visible');
  }

  private readonly onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' || this.pointerId !== null) return;
    e.preventDefault();
    this.pointerId = e.pointerId;
    this.zone.setPointerCapture(e.pointerId);
    this.originX = e.clientX;
    this.originY = e.clientY;
    this.base.classList.add('visible');
    this.update(e.clientX, e.clientY);
  };

  private readonly onMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    e.preventDefault();
    this.update(e.clientX, e.clientY);
  };

  private readonly onUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.pointerId) return;
    this.reset();
  };

  private update(px: number, py: number): void {
    let dx = px - this.originX;
    let dy = py - this.originY;
    let len = Math.sqrt(dx * dx + dy * dy);
    if (len > this.maxRadius) {
      // Drag the base along behind the thumb.
      const excess = len - this.maxRadius;
      this.originX += (dx / len) * excess;
      this.originY += (dy / len) * excess;
      dx = px - this.originX;
      dy = py - this.originY;
      len = this.maxRadius;
    }
    const zoneRect = this.zone.getBoundingClientRect();
    this.base.style.transform = `translate(${this.originX - zoneRect.left}px, ${this.originY - zoneRect.top}px)`;
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const mag = len / this.maxRadius;
    if (mag < this.deadZone) {
      this.x = 0;
      this.y = 0;
      return;
    }
    // Rescale so the output starts at 0 just outside the dead zone.
    const scaled = (mag - this.deadZone) / (1 - this.deadZone);
    this.x = (dx / len) * scaled;
    this.y = (dy / len) * scaled;
  }
}
