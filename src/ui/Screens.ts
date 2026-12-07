import type { KillCause } from '../core/Events';
import { SLIME_COLORS } from '../core/GameConfig';
import { toCss } from '../rendering/Colors';
import { escapeHtml, formatMass, formatTime } from './format';

export interface DeathInfo {
  killerName: string;
  /** How the player died: the death screen says "Absorbed by" or "Crashed by". */
  cause: KillCause;
  killerColor: number;
  maxMass: number;
  maxLevel: number;
  /** False with compression levels off: the screen shows no level. */
  levels: boolean;
  /** Players absorbed or crashed. */
  kills: number;
  timeAlive: number;
}

// The storage key keeps the old name (Massball): saved names stay after the rename.
const NAME_KEY = 'massball.name';

/** The title: each letter is a small slime with its own color and bounce. */
function title(text: string): string {
  return [...text]
    .map((ch, i) => `<span style="--c:${toCss(SLIME_COLORS[(i * 5) % SLIME_COLORS.length])};--i:${i}" aria-hidden="true">${ch}</span>`)
    .join('');
}

function isIosSafariBrowser(): boolean {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

/** Start menu (with the "How to play" button) and death screen (DOM overlays). */
export class Screens {
  private readonly start: HTMLElement;
  private readonly death: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private onPlay: ((name: string) => void) | null = null;
  private onTutorial: (() => void) | null = null;
  private onLevels: (() => void) | null = null;

  constructor(parent: HTMLElement, touch: boolean) {
    this.start = document.createElement('div');
    this.start.className = 'screen start-screen';
    const controls = touch
      ? '<p class="help">Left thumb: move &middot; Hold <b>Boost</b> to escape &middot; <b>Push</b> throws everything back</p>'
      : '<p class="help">Mouse or WASD: move &middot; Space / Shift / left click: boost &middot; E or right click: push</p>';
    const rule =
      '<p class="help">Every player you absorb shatters you for 3 s, and others can steal your pieces. ' +
      'Boost to top speed and you catch fire: nothing pulls or absorbs you, you break lighter players and burn bigger ones. A long boost costs more mass.</p>';
    const install = isIosSafariBrowser()
      ? '<p class="install">Tip: tap <b>Share</b> &rarr; <b>Add to Home Screen</b> for full-screen play.</p>'
      : '';
    this.start.innerHTML = `
      <div class="panel">
        <h1 class="title" aria-label="Massquishy">${title('MASSQUISHY')}</h1>
        <p class="tagline">Gravity is your weapon. Grow, compress, collapse.</p>
        <form class="play-form">
          <input class="name" maxlength="16" placeholder="Your name" autocomplete="off" autocapitalize="off" spellcheck="false" />
          <button class="play" type="submit">Play</button>
        </form>
        <div class="start-buttons">
          <button class="howto" type="button">How to play</button>
          <button class="howto levels" type="button" aria-pressed="true">Levels: On</button>
        </div>
        ${controls}
        ${rule}
        ${install}
      </div>`;
    this.death = document.createElement('div');
    this.death.className = 'screen death-screen hidden';
    parent.append(this.start, this.death);

    const input = this.start.querySelector<HTMLInputElement>('.name');
    const form = this.start.querySelector<HTMLFormElement>('.play-form');
    if (!input || !form) throw new Error('Start screen markup is missing');
    this.nameInput = input;
    try {
      this.nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      // Storage is blocked (sandboxed frame, private mode): start empty.
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.play();
    });
    this.start.querySelector('.howto:not(.levels)')?.addEventListener('click', () => this.onTutorial?.());
    this.start.querySelector('.levels')?.addEventListener('click', () => this.onLevels?.());
  }

  setLevelsHandler(handler: () => void): void {
    this.onLevels = handler;
  }

  /** Shows the state of the levels switch (compression levels on or off). */
  setLevels(on: boolean): void {
    const button = this.start.querySelector<HTMLButtonElement>('.levels');
    if (!button) return;
    button.textContent = on ? 'Levels: On' : 'Levels: Off';
    button.setAttribute('aria-pressed', String(on));
  }

  private play(): void {
    const name = this.nameInput.value.trim().slice(0, 16) || 'Player';
    try {
      localStorage.setItem(NAME_KEY, name);
    } catch {
      // Private mode: the name is not saved. That is fine.
    }
    this.nameInput.blur();
    this.onPlay?.(name);
  }

  setPlayHandler(handler: (name: string) => void): void {
    this.onPlay = handler;
  }

  setTutorialHandler(handler: () => void): void {
    this.onTutorial = handler;
  }

  showStart(): void {
    this.death.classList.add('hidden');
    this.start.classList.remove('hidden');
  }

  hideAll(): void {
    this.start.classList.add('hidden');
    this.death.classList.add('hidden');
  }

  showDeath(info: DeathInfo): void {
    this.death.innerHTML = `
      <div class="panel">
        <p class="absorbed">${info.cause === 'crashed' ? 'Crashed by' : 'Absorbed by'}</p>
        <h2 style="color:${toCss(info.killerColor)}">${escapeHtml(info.killerName)}</h2>
        <dl class="stats">
          <div><dt>Max mass</dt><dd>${formatMass(info.maxMass)}</dd></div>
          ${info.levels ? `<div><dt>Level</dt><dd>L${info.maxLevel}</dd></div>` : ''}
          <div><dt>Kills</dt><dd>${info.kills}</dd></div>
          <div><dt>Time</dt><dd>${formatTime(info.timeAlive)}</dd></div>
        </dl>
        <button class="play again" type="button">Play again</button>
      </div>`;
    this.death.querySelector('.again')?.addEventListener('click', () => this.play());
    this.start.classList.add('hidden');
    this.death.classList.remove('hidden');
  }
}
