import type { Steering } from '../input/Steering';
import type { Camera } from '../rendering/Camera';
import { TUTORIAL_STEPS, type TutorialScript, type TutorialStep } from '../tutorial/TutorialScript';
import { onTap } from './tap';

interface Lesson {
  title: string;
  /** Task text: [touch, desktop]. */
  task: [string, string];
  /** Task text for touch with swipe steering, when it is not the same as with the joystick. */
  swipeTask?: string;
  /** Shown after the task (absorb: while the pieces come back). */
  info?: string;
  success: string;
  /** Control button to point at (touch and desktop). */
  button?: 'btn-boost' | 'btn-repulse';
}

const LESSONS: Record<TutorialStep, Lesson> = {
  move: {
    title: 'Move',
    task: [
      'Put your left thumb down anywhere and drag. Go to the ring.',
      'Move the mouse, or use WASD or the arrow keys. Go to the ring.',
    ],
    swipeTask: 'Swipe anywhere toward the ring. When you lift your finger, you keep going.',
    success: 'Nice moves!',
  },
  eat: {
    title: 'Eat to grow',
    task: ['Eat the glowing food. Every bite makes you heavier.', 'Eat the glowing food. Every bite makes you heavier.'],
    success: 'Yum! You are heavier now.',
  },
  absorb: {
    title: 'Absorb a lighter slime',
    task: ['Lighter slimes are food too. Catch Snack!', 'Lighter slimes are food too. Catch Snack!'],
    info: 'Absorbing a slime shatters you for 3 s. Your pieces fly back to you, but others can steal them.',
    success: 'Got it! Its mass is yours now.',
  },
  escape: {
    title: 'Run from heavier slimes',
    task: [
      'A red ring means that slime can absorb you. Hold Boost and get out of its ring!',
      'A red ring means that slime can absorb you. Hold Space to boost and get out of its ring!',
    ],
    success: 'You got away! Boost also sets you on fire when a heavier slime holds you tight. Boost costs a little mass.',
    button: 'btn-boost',
  },
  fire: {
    title: 'Catch fire',
    task: [
      'Hold Boost and fly straight at Giant. After half a second you catch fire: nothing pulls or absorbs you, and your hit burns Giant!',
      'Hold Space and fly straight at Giant. After half a second you catch fire: nothing pulls or absorbs you, and your hit burns Giant!',
    ],
    success: 'It burns! Pieces break off, and it loses more mass while it burns. Hit a lighter slime on fire and it breaks apart.',
    button: 'btn-boost',
  },
  push: {
    title: 'Push',
    task: [
      'Tap Push: everything near you flies away, and a shield keeps everybody out for a moment. Bigger slimes push harder.',
      'Press E or right click: everything near you flies away, and nobody can absorb you for a moment.',
    ],
    success: 'Boom!',
    button: 'btn-repulse',
  },
  compress: {
    title: 'Compress',
    task: [
      'Grow to 400 mass. Then you compress: smaller, denser, with stronger gravity.',
      'Grow to 400 mass. Then you compress: smaller, denser, with stronger gravity.',
    ],
    success: 'Level 1: smaller, denser, stronger gravity. You compress again at every 4× mass.',
  },
};

/**
 * The tutorial on screen: a card with the current lesson at the top, a ring
 * on the target in the arena, an arrow at the screen edge when the target is
 * outside the view, and a final panel. It only reads the script.
 */
export class TutorialOverlay {
  private readonly root: HTMLElement;
  private readonly card: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly textEl: HTMLElement;
  private readonly dotsEl: HTMLElement;
  private readonly marker: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly final: HTMLElement;
  private readonly touch: boolean;
  private steering: Steering = 'joystick';
  private shown = '';
  private hinted: HTMLElement | null = null;
  private onSkip: (() => void) | null = null;
  private onDone: (() => void) | null = null;

  constructor(parent: HTMLElement, touch: boolean) {
    this.touch = touch;
    this.root = document.createElement('div');
    this.root.className = 'tutorial hidden';
    this.root.innerHTML = `
      <div class="tut-marker"></div>
      <div class="tut-arrow"></div>
      <div class="tut-card" role="status" aria-live="polite">
        <div class="tut-head"><span class="tut-step"></span><button class="tut-skip" type="button">Skip</button></div>
        <h3 class="tut-title"></h3>
        <p class="tut-text"></p>
        <div class="tut-dots">${TUTORIAL_STEPS.map(() => '<span></span>').join('')}</div>
      </div>
      <div class="screen tut-final hidden">
        <div class="panel">
          <h2>You are ready!</h2>
          <p class="tagline">Absorb lighter slimes, run from red rings, catch fire to burn giants, push when you are in trouble. Eat, grow, squish them all!</p>
          <button class="play tut-play" type="button">Play</button>
        </div>
      </div>`;
    parent.appendChild(this.root);
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = this.root.querySelector<T>(sel);
      if (!el) throw new Error(`Tutorial element ${sel} is missing`);
      return el;
    };
    this.card = q('.tut-card');
    this.stepEl = q('.tut-step');
    this.titleEl = q('.tut-title');
    this.textEl = q('.tut-text');
    this.dotsEl = q('.tut-dots');
    this.marker = q('.tut-marker');
    this.arrow = q('.tut-arrow');
    this.final = q('.tut-final');
    onTap(q('.tut-skip'), () => this.onSkip?.());
    onTap(q('.tut-play'), () => this.onDone?.());
  }

  setHandlers(onSkip: () => void, onDone: () => void): void {
    this.onSkip = onSkip;
    this.onDone = onDone;
  }

  /** The touch steering that the task texts tell about. */
  setSteering(steering: Steering): void {
    this.steering = steering;
    this.shown = '';
  }

  show(): void {
    this.shown = '';
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.setHint(null);
  }

  update(script: TutorialScript, cam: Camera): void {
    const finished = script.phase === 'finished';
    const key = `${script.stepIndex}:${script.phase}`;
    if (key !== this.shown) {
      this.shown = key;
      this.render(script);
    }
    this.card.classList.toggle('hidden', finished);
    this.final.classList.toggle('hidden', !finished);
    this.placeMarker(finished ? null : script.target, cam);
  }

  private render(script: TutorialScript): void {
    const lesson = LESSONS[script.step];
    const index = script.stepIndex;
    this.stepEl.textContent = `How to play · ${index + 1}/${script.stepCount}`;
    this.titleEl.textContent = script.phase === 'success' ? `✓ ${lesson.title}` : lesson.title;
    let text = lesson.task[this.touch ? 0 : 1];
    if (this.touch && this.steering === 'swipe' && lesson.swipeTask) text = lesson.swipeTask;
    if (script.phase === 'info' && lesson.info) text = lesson.info;
    if (script.phase === 'success') text = lesson.success;
    this.textEl.textContent = text;
    this.card.classList.toggle('success', script.phase === 'success');
    this.card.classList.remove('pop');
    // Restart the pop animation for the new text.
    void this.card.offsetWidth;
    this.card.classList.add('pop');
    const dots = this.dotsEl.children;
    for (let i = 0; i < dots.length; i++) {
      (dots[i] as HTMLElement).style.display = i < script.stepCount ? '' : 'none';
      dots[i].className = i < index || (i === index && script.phase === 'success') ? 'done' : i === index ? 'current' : '';
    }
    this.setHint(script.phase === 'task' && lesson.button ? document.getElementById(lesson.button) : null);
  }

  private setHint(el: HTMLElement | null): void {
    if (this.hinted === el) return;
    this.hinted?.classList.remove('hint');
    this.hinted = el;
    el?.classList.add('hint');
  }

  /** A ring on the target, or an arrow at the screen edge when it is outside the view. */
  private placeMarker(target: { x: number; y: number; radius: number } | null, cam: Camera): void {
    if (!target) {
      this.marker.style.display = 'none';
      this.arrow.style.display = 'none';
      return;
    }
    const sx = cam.worldToScreenX(target.x);
    const sy = cam.worldToScreenY(target.y);
    const w = cam.viewWidth;
    const h = cam.viewHeight;
    const r = Math.max(22, target.radius * cam.zoom);
    const inside = sx > -r * 0.3 && sx < w + r * 0.3 && sy > -r * 0.3 && sy < h + r * 0.3;
    this.marker.style.display = 'block';
    this.marker.style.left = `${sx}px`;
    this.marker.style.top = `${sy}px`;
    this.marker.style.width = `${r * 2}px`;
    this.marker.style.height = `${r * 2}px`;
    if (inside) {
      this.arrow.style.display = 'none';
      return;
    }
    // Arrow on the edge, pointing at the target.
    const cx = w / 2;
    const cy = h / 2;
    const dx = sx - cx;
    const dy = sy - cy;
    const margin = 34;
    const k = Math.min((cx - margin) / Math.max(1e-6, Math.abs(dx)), (cy - margin) / Math.max(1e-6, Math.abs(dy)));
    this.arrow.style.display = 'block';
    this.arrow.style.left = `${cx + dx * k}px`;
    this.arrow.style.top = `${cy + dy * k}px`;
    this.arrow.style.transform = `translate(-50%, -50%) rotate(${Math.atan2(dy, dx)}rad)`;
  }
}
