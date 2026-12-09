import { t } from '../ui/i18n';

export type AbilityAction = 'repulse';

interface ButtonState {
  el: HTMLButtonElement;
  cooldownEl: HTMLElement;
}

/**
 * Right-thumb buttons: a large hold-to-boost button and the Push button.
 * Each button tracks its own pointer, so boost can be held while the other
 * thumb steers and while another finger taps Push. The buttons also work
 * with a mouse.
 */
export class MobileControls {
  boostHeld = false;
  private readonly queued = new Set<AbilityAction>();
  private readonly boostPointers = new Set<number>();
  private readonly buttons = new Map<AbilityAction | 'boost', ButtonState>();

  constructor(root: HTMLElement) {
    const boost = this.createButton(root, 'boost', t('btn.boost'), 'Space', 'btn-boost');
    this.createButton(root, 'repulse', t('btn.push'), 'E', 'btn-repulse');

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

    for (const action of ['repulse'] as const) {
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

  reset(): void {
    this.boostPointers.clear();
    this.boostHeld = false;
    this.queued.clear();
    for (const b of this.buttons.values()) b.el.classList.remove('pressed');
  }
}
