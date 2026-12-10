import { t } from '../ui/i18n';

export type AbilityAction = 'repulse';

interface ButtonState {
  el: HTMLButtonElement;
  cooldownEl: HTMLElement;
}

/** Time (ms) of the wave animation after a push (style.css). The cooldown sweep shows after it. */
const PUSH_WAVE_MS = 550;
/** Embers that rise from the Boost flame while it burns. */
const EMBERS = 5;

/** One flame: a round bottom and three tongues, in a 100 x 120 box. */
const FLAME_PATH =
  'M50 116C30 116 14 101 14 80C14 62 22 50 21 30C28 36 33 42 36 48C36 30 44 14 56 2' +
  'C56 16 62 30 68 40C72 36 79 32 82 24C88 40 86 60 86 80C86 101 70 116 50 116Z';

/** A flame tongue that points up from (0, 0). */
const TONGUE_PATH = 'M0 0C-10 -6 -11 -16 0 -30C11 -16 10 -6 0 0Z';

/** A copy of the flame, scaled about the point (50, 86), as a layer of the flame. */
function flameLayer(cls: string, scale: number): string {
  const k = 1 - scale;
  return `<g class="${cls}"><use href="#btn-flame" transform="matrix(${scale} 0 0 ${scale} ${50 * k} ${86 * k})"/></g>`;
}

/** A flame tongue at (x, y), turned by `angle` degrees. It shows only while the flame burns (style.css). */
function tongue(x: number, y: number, angle: number, scale: number): string {
  return `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})"><path class="tongue" d="${TONGUE_PATH}"/></g>`;
}

/**
 * Boost: the button is a flame, in the colors of the fire in the arena
 * (rendering/Fire.ts): deep red, orange, yellow and a white-hot heart.
 */
const FLAME_SVG =
  '<svg viewBox="0 0 100 120" aria-hidden="true">' +
  '<defs>' +
  `<path id="btn-flame" d="${FLAME_PATH}"/>` +
  '<linearGradient id="btn-flame-body" x1="0" y1="0" x2="0" y2="1">' +
  '<stop offset="0" stop-color="#ff7a22"/><stop offset="0.5" stop-color="#ff4a1c"/><stop offset="1" stop-color="#c81e14"/>' +
  '</linearGradient>' +
  '</defs>' +
  // The aura and the tongues show only while the flame burns (style.css).
  flameLayer('flame-aura', 1.14) +
  '<g class="tongues">' +
  tongue(24, 40, -16, 0.95) +
  tongue(55, 16, 4, 1) +
  tongue(80, 36, 18, 0.9) +
  '</g>' +
  '<use class="flame-body" href="#btn-flame" fill="url(#btn-flame-body)"/>' +
  flameLayer('flame-mid', 0.74) +
  flameLayer('flame-core', 0.5) +
  flameLayer('flame-heart', 0.26) +
  '<ellipse class="gloss" cx="31" cy="72" rx="6" ry="11" transform="rotate(24 31 72)"/>' +
  '</svg>';

/** SVG path of a wavy circle around (50, 50): radius `r`, wave height `amp`, `waves` crests, turned by `turn` (rad). */
function wavyCircle(r: number, amp: number, waves: number, turn: number): string {
  const n = waves * 6;
  const pts: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const rr = r + amp * Math.cos(waves * a + turn);
    pts.push(50 + Math.cos(a) * rr, 50 + Math.sin(a) * rr);
  }
  const f = (v: number): string => v.toFixed(1);
  // Quadratic curves through the midpoints give a smooth outline.
  const mid = (i: number): string => {
    const j = (i + 1) % n;
    return `${f((pts[2 * i] + pts[2 * j]) / 2)} ${f((pts[2 * i + 1] + pts[2 * j + 1]) / 2)}`;
  };
  let d = `M${mid(n - 1)}`;
  for (let i = 0; i < n; i++) d += `Q${f(pts[2 * i])} ${f(pts[2 * i + 1])} ${mid(i)}`;
  return d + 'Z';
}

/** A wavy ring: a dark edge under a light line. */
function waveRing(cls: string, r: number, amp: number, waves: number, turn: number): string {
  const d = wavyCircle(r, amp, waves, turn);
  return `<g class="wave ${cls}"><path class="wave-edge" d="${d}"/><path class="wave-line" d="${d}"/></g>`;
}

/** Push: nested wavy rings around a wavy core, like a shockwave. On a push the rings go out (style.css). */
const WAVES_SVG =
  '<svg viewBox="0 0 100 100" aria-hidden="true">' +
  '<defs>' +
  '<radialGradient id="btn-wave-core" cx="0.4" cy="0.35" r="0.75">' +
  '<stop offset="0" stop-color="#e2fcff"/><stop offset="0.5" stop-color="#38d9ff"/><stop offset="1" stop-color="#1a9fd6"/>' +
  '</radialGradient>' +
  '</defs>' +
  `<path class="wave-base" d="${wavyCircle(45, 1.4, 12, 0)}"/>` +
  waveRing('wave-out', 45, 1.4, 12, 0) +
  waveRing('wave-in', 30, 1.4, 9, 0.6) +
  `<g class="wave-core"><path class="core-fill" fill="url(#btn-wave-core)" d="${wavyCircle(17, 1.4, 7, 0.3)}"/>` +
  '<ellipse class="gloss" cx="44" cy="42" rx="5" ry="3" transform="rotate(-30 44 42)"/></g>' +
  '</svg>';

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
  private readonly wasAvailable = new Map<AbilityAction, boolean>();
  private pushTimer = 0;
  /** performance.now() of the last wave animation. */
  private pushWavesAt = -Infinity;

  constructor(root: HTMLElement) {
    const boost = this.createButton(root, 'boost', t('btn.boost'), 'Space', 'btn-boost', FLAME_SVG);
    this.createButton(root, 'repulse', t('btn.push'), 'E', 'btn-repulse', WAVES_SVG);

    for (let i = 0; i < EMBERS; i++) {
      const ember = document.createElement('span');
      ember.className = 'ember';
      ember.style.setProperty('--i', String(i));
      boost.el.insertBefore(ember, boost.cooldownEl);
    }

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
        // No waves during the cooldown: the press does nothing then.
        if (!b.el.classList.contains('disabled')) this.playPushWaves(b.el);
      });
      const up = (): void => b.el.classList.remove('pressed');
      b.el.addEventListener('pointerup', up);
      b.el.addEventListener('pointercancel', up);
      b.el.addEventListener('pointerleave', up);
    }
  }

  private createButton(root: HTMLElement, action: AbilityAction | 'boost', label: string, key: string, id: string, shapeSvg: string): ButtonState {
    const el = document.createElement('button');
    el.id = id;
    el.className = 'ctrl-btn';
    el.type = 'button';
    el.setAttribute('aria-label', label);
    // The button is a round hit area; the shape inside it is what the player sees.
    // The cooldown sweep shows above the shape, the label shows above the sweep.
    const shape = document.createElement('span');
    shape.className = 'shape';
    shape.innerHTML = shapeSvg;
    const cooldownEl = document.createElement('span');
    cooldownEl.className = 'cooldown';
    const tag = document.createElement('span');
    tag.className = 'tag';
    const text = document.createElement('span');
    text.className = 'label';
    text.textContent = label;
    const keyHint = document.createElement('span');
    keyHint.className = 'key';
    keyHint.textContent = key;
    tag.append(text, keyHint);
    el.append(shape, cooldownEl, tag);
    root.appendChild(el);
    const state = { el, cooldownEl };
    this.buttons.set(action, state);
    return state;
  }

  /** The waves go out from the Push button. The cooldown sweep shows when they are gone (style.css). */
  private playPushWaves(el: HTMLElement): void {
    this.pushWavesAt = performance.now();
    el.classList.remove('pushing');
    void el.offsetWidth; // Read the layout, so that the animation starts again.
    el.classList.add('pushing');
    window.clearTimeout(this.pushTimer);
    this.pushTimer = window.setTimeout(() => el.classList.remove('pushing'), PUSH_WAVE_MS);
  }

  /** Takes the queued ability presses (each press is used once). */
  consume(action: AbilityAction): boolean {
    return this.queued.delete(action);
  }

  /** Cooldown display: fraction 0..1 of the cooldown that is left. */
  setCooldown(action: AbilityAction, fraction: number, available: boolean): void {
    const b = this.buttons.get(action);
    if (!b) return;
    // A push from the keyboard also sends the waves out. A tap on the button sent them already,
    // at most a network round trip before the cooldown starts.
    if (this.wasAvailable.get(action) && !available && performance.now() - this.pushWavesAt > 1000) this.playPushWaves(b.el);
    this.wasAvailable.set(action, available);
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
