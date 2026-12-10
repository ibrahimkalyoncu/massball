import type { Steering } from '../input/Steering';
import { playerMaxSpeed } from '../physics/MassModel';
import type { Camera } from '../rendering/Camera';
import { DEMO_STEPS, TUTORIAL_STEPS, type TutorialScript, type TutorialStep } from '../tutorial/TutorialScript';
import { formatMass } from './format';
import { formatDecimal, t } from './i18n';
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
  /** Shown while the game plays the lesson (the demo): it names what the player sees. */
  demo?: string;
  /** Control button to point at (touch and desktop). */
  button?: 'btn-boost' | 'btn-repulse';
  /** The live numbers under the text: mass and its change (eat), and the speed too (boost). */
  stats?: 'mass' | 'speed';
}

/** The lessons in the current language. */
function lessons(): Record<TutorialStep, Lesson> {
  return {
    move: {
      title: t('tut.move.title'),
      task: [t('tut.move.touch'), t('tut.move.desktop')],
      swipeTask: t('tut.move.swipe'),
      success: t('tut.move.success'),
    },
    eat: {
      title: t('tut.eat.title'),
      task: [t('tut.eat.task'), t('tut.eat.task')],
      success: t('tut.eat.success'),
      demo: t('tut.eat.demo'),
      stats: 'mass',
    },
    absorb: {
      title: t('tut.absorb.title'),
      task: [t('tut.absorb.task'), t('tut.absorb.task')],
      info: t('tut.absorb.info'),
      success: t('tut.absorb.success'),
      demo: t('tut.absorb.demo'),
    },
    boost: {
      title: t('tut.boost.title'),
      task: [t('tut.boost.touch'), t('tut.boost.desktop')],
      success: t('tut.boost.success'),
      demo: t('tut.boost.demo'),
      button: 'btn-boost',
      stats: 'speed',
    },
    escape: {
      title: t('tut.escape.title'),
      task: [t('tut.escape.touch'), t('tut.escape.desktop')],
      success: t('tut.escape.success'),
      demo: t('tut.escape.demo'),
      button: 'btn-boost',
    },
    fire: {
      title: t('tut.fire.title'),
      task: [t('tut.fire.touch'), t('tut.fire.desktop')],
      success: t('tut.fire.success'),
      demo: t('tut.fire.demo'),
      button: 'btn-boost',
    },
    trap: {
      title: t('tut.trap.title'),
      task: [t('tut.trap.touch'), t('tut.trap.desktop')],
      info: t('tut.trap.info'),
      success: t('tut.trap.success'),
      demo: t('tut.trap.demo'),
      button: 'btn-boost',
    },
    push: {
      title: t('tut.push.title'),
      task: [t('tut.push.touch'), t('tut.push.desktop')],
      success: t('tut.push.success'),
      demo: t('tut.push.demo'),
      button: 'btn-repulse',
    },
    compress: {
      title: t('tut.compress.title'),
      task: [t('tut.compress.task'), t('tut.compress.task')],
      success: t('tut.compress.success'),
      demo: t('tut.compress.demo'),
    },
  };
}

/** Seconds over which the shown speed factor follows the real one (it does not flicker). */
const SPEED_SMOOTH = 0.15;

/**
 * The tutorial on screen: a card with the current lesson at the top, a ring
 * on the target in the arena, an arrow at the screen edge when the target is
 * outside the view, and a final panel. In a demo the card says "Watch", then
 * "Your turn". Each new scene (a lesson, its demo, the player's turn, a new
 * try) starts with a short flash, so the jump reads as a new scene. It only
 * reads the script.
 */
export class TutorialOverlay {
  private readonly root: HTMLElement;
  private readonly card: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly pillEl: HTMLElement;
  private readonly titleEl: HTMLElement;
  private readonly textEl: HTMLElement;
  private readonly statsEl: HTMLElement;
  private readonly massEl: HTMLElement;
  private readonly deltaEl: HTMLElement;
  private readonly speedEl: HTMLElement;
  private readonly dotsEl: HTMLElement;
  private readonly flash: HTMLElement;
  private readonly marker: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly final: HTMLElement;
  private readonly touch: boolean;
  private readonly lessons = lessons();
  private steering: Steering = 'joystick';
  private shown = '';
  /** The texts of the stats row now in the DOM (mass, change, speed). */
  private readonly statsShown = ['', '', ''];
  private speedFactor = 0;
  /** performance.now() at the last update (0: none yet). */
  private lastFrame = 0;
  /** The script's scene count at the last frame (-1: not known yet, no flash). */
  private scenes = -1;
  private hinted: HTMLElement | null = null;
  private onSkip: (() => void) | null = null;
  private onDone: (() => void) | null = null;

  constructor(parent: HTMLElement, touch: boolean) {
    this.touch = touch;
    this.root = document.createElement('div');
    this.root.className = 'tutorial hidden';
    this.root.innerHTML = `
      <div class="tut-flash" aria-hidden="true"></div>
      <div class="tut-marker"></div>
      <div class="tut-arrow"></div>
      <div class="tut-card" role="status" aria-live="polite">
        <div class="tut-head"><span class="tut-step"></span><span class="tut-pill hidden"></span><button class="tut-skip" type="button">${t('tut.skip')}</button></div>
        <h3 class="tut-title"></h3>
        <p class="tut-text"></p>
        <div class="tut-stats hidden" aria-hidden="true"><span class="tut-mass"></span><span class="tut-delta"></span><span class="tut-speed"></span></div>
        <div class="tut-dots">${TUTORIAL_STEPS.map(() => '<span></span>').join('')}</div>
      </div>
      <div class="screen tut-final hidden">
        <div class="panel">
          <h2>${t('tut.ready')}</h2>
          <p class="tagline">${t('tut.readyText')}</p>
          <button class="play tut-play" type="button">${t('play')}</button>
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
    this.pillEl = q('.tut-pill');
    this.titleEl = q('.tut-title');
    this.textEl = q('.tut-text');
    this.statsEl = q('.tut-stats');
    this.massEl = q('.tut-mass');
    this.deltaEl = q('.tut-delta');
    this.speedEl = q('.tut-speed');
    this.dotsEl = q('.tut-dots');
    this.flash = q('.tut-flash');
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
    this.scenes = -1;
    this.root.classList.remove('hidden');
  }

  hide(): void {
    this.root.classList.add('hidden');
    this.setHint(null);
  }

  update(script: TutorialScript, cam: Camera): void {
    const now = performance.now();
    const dt = this.lastFrame > 0 ? Math.min(0.1, (now - this.lastFrame) / 1000) : 0;
    this.lastFrame = now;
    const finished = script.phase === 'finished';
    if (this.scenes >= 0 && script.scenes !== this.scenes) this.playFlash();
    this.scenes = script.scenes;
    const key = `${script.stepIndex}:${script.phase}:${script.demo}`;
    if (key !== this.shown) {
      this.shown = key;
      this.render(script);
    }
    if (!finished) this.updateStats(script, dt);
    this.card.classList.toggle('hidden', finished);
    this.final.classList.toggle('hidden', !finished);
    this.placeMarker(finished ? null : script.target, cam);
  }

  private render(script: TutorialScript): void {
    const lesson = this.lessons[script.step];
    const index = script.stepIndex;
    const demo = script.demo;
    // A demo that is done is not a lesson that is done: the player's turn comes next.
    const done = script.phase === 'success' && !demo;
    this.stepEl.textContent = t('tut.step', { n: index + 1, count: script.stepCount });
    const pill = demo ? t('tut.watch') : DEMO_STEPS.has(script.step) ? t('tut.yourTurn') : '';
    this.pillEl.textContent = pill;
    this.pillEl.classList.toggle('hidden', pill === '');
    this.pillEl.classList.toggle('watch', demo);
    this.titleEl.textContent = done ? `✓ ${lesson.title}` : lesson.title;
    let text = lesson.task[this.touch ? 0 : 1];
    if (this.touch && this.steering === 'swipe' && lesson.swipeTask) text = lesson.swipeTask;
    if (demo && lesson.demo) text = lesson.demo;
    if (script.phase === 'info' && lesson.info) text = lesson.info;
    if (script.phase === 'success') text = demo ? t('tut.nowYou') : lesson.success;
    this.textEl.textContent = text;
    this.card.classList.toggle('success', done);
    this.card.classList.toggle('demo', demo);
    this.card.classList.remove('pop');
    // Restart the pop animation for the new text.
    void this.card.offsetWidth;
    this.card.classList.add('pop');
    const dots = this.dotsEl.children;
    for (let i = 0; i < dots.length; i++) {
      (dots[i] as HTMLElement).style.display = i < script.stepCount ? '' : 'none';
      dots[i].className = i < index || (i === index && done) ? 'done' : i === index ? 'current' : '';
    }
    this.statsEl.classList.toggle('hidden', !lesson.stats);
    this.speedEl.classList.toggle('hidden', lesson.stats !== 'speed');
    // The hint shows in the demo too: the player sees which button the demo holds.
    this.setHint(script.phase === 'task' && lesson.button ? document.getElementById(lesson.button) : null);
  }

  /**
   * The live numbers of the eat and boost lessons: the mass, its change in
   * this lesson, and in the boost lesson the speed as a factor of the normal
   * top speed. The DOM changes only when a text changes.
   */
  private updateStats(script: TutorialScript, dt: number): void {
    const stats = this.lessons[script.step].stats;
    const p = script.local;
    if (!stats || !p) return;
    const change = Math.round(p.mass) - Math.round(script.startMass);
    const mass = `${t('hud.mass')} ${formatMass(p.mass)}`;
    const delta = change > 0 ? `+${formatMass(change)}` : change < 0 ? `−${formatMass(-change)}` : '';
    let speed = '';
    if (stats === 'speed') {
      const factor = Math.hypot(p.vx, p.vy) / playerMaxSpeed(p.mass, script.world.config);
      this.speedFactor += (factor - this.speedFactor) * Math.min(1, dt / SPEED_SMOOTH);
      speed = `×${formatDecimal(this.speedFactor)}`;
    }
    const shown = this.statsShown;
    if (shown[0] !== mass) this.massEl.textContent = shown[0] = mass;
    if (shown[1] !== delta) {
      this.deltaEl.textContent = shown[1] = delta;
      this.deltaEl.classList.toggle('down', change < 0);
    }
    if (shown[2] !== speed) this.speedEl.textContent = shown[2] = speed;
  }

  /** A short flash over the screen: the jump to a new scene reads as a cut. */
  private playFlash(): void {
    this.flash.classList.remove('on');
    // Restart the animation.
    void this.flash.offsetWidth;
    this.flash.classList.add('on');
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
