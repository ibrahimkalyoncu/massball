export type AbilityAction = 'cutter' | 'repulse' | 'magnet';

interface ButtonState {
  el: HTMLButtonElement;
  cooldownEl: HTMLElement;
}

/**
 * Right-thumb buttons: a large hold-to-boost button and three ability
 * buttons. Each button tracks its own pointer, so boost can be held while
 * the other thumb steers and while another finger taps an ability.
 * The buttons also work with a mouse.
 */
export class MobileControls {
  boostHeld = false;
  private readonly queued = new Set<AbilityAction>();
  private readonly boostPointers = new Set<number>();
  private readonly buttons = new Map<AbilityAction | 'boost', ButtonState>();
  private readonly magnetBadge: HTMLElement;

  constructor(root: HTMLElement) {
    const boost = this.createButton(root, 'boost', 'Boost', 'Space', 'btn-boost');
    this.createButton(root, 'cutter', 'Cut', 'Q', 'btn-cutter');
    this.createButton(root, 'repulse', 'Push', 'E', 'btn-repulse');
    const magnet = this.createButton(root, 'magnet', 'Magnet', 'F', 'btn-magnet');
    this.magnetBadge = document.createElement('span');
    this.magnetBadge.className = 'badge';
    magnet.el.appendChild(this.magnetBadge);

    const press = (e: PointerEvent): void => {
      e.preventDefault();
      boost.el.setPointerCapture(e.pointerId);
      this.boostPointers.add(e.pointerId);
      this.boostHeld = true;
      boost.el.classList.add('pressed');
    };
    const release = (e: PointerEvent): void => {
      this.boostPointers.delete(e.pointerId);
      if (this.boostPointers.size === 0) {
        this.boostHeld = false;
        boost.el.classList.remove('pressed');
      }
    };
    boost.el.addEventListener('pointerdown', press);
    boost.el.addEventListener('pointerup', release);
    boost.el.addEventListener('pointercancel', release);
    boost.el.addEventListener('lostpointercapture', release);

    for (const action of ['cutter', 'repulse', 'magnet'] as const) {
      const b = this.buttons.get(action);
      if (!b) continue;
      b.el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        this.queued.add(action);
        b.el.classList.add('pressed');
      });
      const up = (): void => b.el.classList.remove('pressed');
      b.el.addEventListener('pointerup', up);
      b.el.addEventListener('pointercancel', up);
      b.el.addEventListener('pointerleave', up);
    }
  }

  private createButton(root: HTMLElement, action: AbilityAction | 'boost', label: string, key: string, id: string): ButtonState {
    const el = document.createElement('button');
    el.id = id;
    el.className = 'ctrl-btn';
    el.type = 'button';
    el.setAttribute('aria-label', label);
    const cooldownEl = document.createElement('span');
    cooldownEl.className = 'cooldown';
    const text = document.createElement('span');
    text.className = 'label';
    text.textContent = label;
    const keyHint = document.createElement('span');
    keyHint.className = 'key';
    keyHint.textContent = key;
    el.append(cooldownEl, text, keyHint);
    root.appendChild(el);
    const state = { el, cooldownEl };
    this.buttons.set(action, state);
    return state;
  }

  /** Takes the queued ability presses (each press is used once). */
  consume(action: AbilityAction): boolean {
    return this.queued.delete(action);
  }

  /** Cooldown display: fraction 0..1 of the cooldown that is left. */
  setCooldown(action: AbilityAction, fraction: number, available: boolean): void {
    const b = this.buttons.get(action);
    if (!b) return;
    b.cooldownEl.style.setProperty('--cd', String(Math.max(0, Math.min(1, fraction))));
    b.el.classList.toggle('disabled', !available);
  }

  setBoostState(active: boolean, available: boolean): void {
    const b = this.buttons.get('boost');
    if (!b) return;
    b.el.classList.toggle('active', active);
    b.el.classList.toggle('disabled', !available);
  }

  setMagnetCount(count: number, activeFraction: number): void {
    this.magnetBadge.textContent = count > 0 ? String(count) : '';
    const b = this.buttons.get('magnet');
    if (b) {
      b.el.classList.toggle('active', activeFraction > 0);
      b.el.style.setProperty('--active', String(activeFraction));
    }
  }

  reset(): void {
    this.boostPointers.clear();
    this.boostHeld = false;
    this.queued.clear();
    for (const b of this.buttons.values()) b.el.classList.remove('pressed');
  }
}
