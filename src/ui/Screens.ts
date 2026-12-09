import { SLIME_COLORS } from '../core/GameConfig';
import { isNativeApp } from '../core/Platform';
import type { LifeScore, ScorePart } from '../core/Score';
import { steeringLabel, type Steering } from '../input/Steering';
import { LEADERBOARD_PERIODS, type LeaderboardPeriod, type LeaderboardResponse } from '../networking/Leaderboard';
import type { DeathInfo } from '../networking/Protocol';
import { toCss } from '../rendering/Colors';
import { escapeHtml, formatMass, formatTime } from './format';
import { onTap } from './tap';

export type { DeathInfo } from '../networking/Protocol';

/** The score part of the death screen. */
export interface DeathScore {
  /** The score of the life that ended. */
  score: LifeScore;
  /** The points total, with this life. */
  points: number;
  /** The life beat the best score of one life. */
  newBest: boolean;
  /** The points of the match so far, with this life. */
  match: number;
}

const PERIOD_LABELS: Record<LeaderboardPeriod, string> = { week: 'Week', month: 'Month', year: 'Year', all: 'All time' };

/** Whole points with thousands separators: 12345 -> "12,345". */
function formatPoints(points: number): string {
  return Math.round(points).toLocaleString('en-US');
}

/** The stat of a score part, in the unit of the part. */
function partValue(part: ScorePart): string {
  switch (part.id) {
    case 'mass':
      return formatMass(part.value);
    case 'rank':
      return `#${part.value}`;
    case 'king':
    case 'time':
      return formatTime(part.value);
    default:
      return String(part.value);
  }
}

function scoreRow(label: string, value: string, points: string): string {
  return `<li><span class="part-label">${label}</span><span class="part-value">${value}</span><span class="part-points">${points}</span></li>`;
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
  if (isNativeApp) return false;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

/** Start menu (with the "How to play" button), pause menu and death screen (DOM overlays). */
export class Screens {
  private readonly start: HTMLElement;
  private readonly death: HTMLElement;
  private readonly pause: HTMLElement;
  /** The leaderboards (week, month, year, all time). */
  private readonly ranks: HTMLElement;
  private loadRanks: ((period: LeaderboardPeriod) => Promise<LeaderboardResponse | null>) | null = null;
  private ranksPeriod: LeaderboardPeriod = 'week';
  private readonly menuButton: HTMLButtonElement;
  private readonly nameInput: HTMLInputElement;
  private readonly playButton: HTMLButtonElement;
  private readonly statusEl: HTMLElement;
  private readonly pointsEl: HTMLElement;
  private onPlay: ((name: string) => void) | null = null;
  private onTutorial: (() => void) | null = null;
  private onMode: (() => void) | null = null;
  private onMenu: (() => void) | null = null;
  private onSound: (() => void) | null = null;
  private onVibrate: (() => void) | null = null;
  private onMusic: (() => void) | null = null;
  private onControls: (() => void) | null = null;
  private onPause: (() => void) | null = null;
  private onResume: (() => void) | null = null;
  private onLeave: (() => void) | null = null;
  private online = false;
  private busy = false;

  constructor(parent: HTMLElement, touch: boolean) {
    this.start = document.createElement('div');
    this.start.className = 'screen start-screen';
    const controls = touch
      ? '<p class="help"><span class="move-help">Left thumb: move</span> &middot; Hold <b>Boost</b> to escape &middot; <b>Push</b> throws everything back and shields you</p>'
      : '<p class="help">Mouse or WASD: move &middot; Space / Shift / left click: boost &middot; E or right click: push</p>';
    const rule =
      '<p class="help">Absorb lighter slimes to grow. A bigger slime that catches you bites off a big piece; only the smallest slimes are eaten whole. ' +
      'Boost to top speed, or boost while a heavier player holds you, and you catch fire: nothing pulls or absorbs you, you break lighter players and burn bigger ones. Fly a loop through your own flame trail and everything inside explodes; the pieces of the players fly to you. A long boost costs more mass.</p>';
    const install = isIosSafariBrowser()
      ? '<p class="install">Tip: tap <b>Share</b> &rarr; <b>Add to Home Screen</b> for full-screen play.</p>'
      : '';
    this.start.innerHTML = `
      <div class="panel">
        <h1 class="title" aria-label="Massquishy">${title('MASSQUISHY')}</h1>
        <p class="tagline">Gravity is your weapon. Eat, grow, squish them all.</p>
        <p class="dedication">For my kids Adriano &amp; Zehra<svg class="heart" viewBox="0 0 24 22" aria-hidden="true"><path d="M12 21.6 10.3 20C4.1 14.4 0 10.7 0 6.2 0 2.7 2.7 0 6.2 0c2 0 3.9.9 5.8 2.6C13.9.9 15.8 0 17.8 0 21.3 0 24 2.7 24 6.2c0 4.5-4.1 8.2-10.3 13.8L12 21.6z"/></svg></p>
        <form class="play-form">
          <input class="name" maxlength="16" placeholder="Your name" autocomplete="off" autocapitalize="off" spellcheck="false" />
          <button class="play" type="button">Play</button>
        </form>
        <p class="points-line" hidden></p>
        <p class="online-status" hidden></p>
        <div class="start-buttons">
          <button class="howto learn" type="button">How to play</button>
          <button class="howto ranks-open" type="button" hidden>Leaderboard</button>
          <button class="howto mode" type="button" aria-pressed="false" hidden>Solo</button>
          <button class="howto sound" type="button" aria-pressed="true">Sound: On</button>
          <button class="howto music" type="button" aria-pressed="true">Music: Arcade</button>
          <button class="howto vibrate" type="button" aria-pressed="true" hidden>Vibrate: On</button>
          <button class="howto controls" type="button" hidden>Controls: Joystick</button>
        </div>
        ${controls}
        ${rule}
        ${install}
      </div>`;
    this.death = document.createElement('div');
    this.death.className = 'screen death-screen hidden';
    this.pause = document.createElement('div');
    this.pause.className = 'screen pause-screen hidden';
    this.pause.innerHTML = `
      <div class="panel">
        <h2 class="pause-title">Paused</h2>
        <p class="pause-note" hidden>Online play goes on while this menu is open. Your slime stops steering.</p>
        <button class="play resume" type="button">Resume</button>
        <div class="start-buttons">
          <button class="howto sound" type="button" aria-pressed="true">Sound: On</button>
          <button class="howto music" type="button" aria-pressed="true">Music: Arcade</button>
          <button class="howto vibrate" type="button" aria-pressed="true" hidden>Vibrate: On</button>
          <button class="howto controls" type="button" hidden>Controls: Joystick</button>
          <button class="howto leave" type="button">Leave game</button>
        </div>
      </div>`;
    // The pause button of the game (top left, only while playing).
    this.menuButton = document.createElement('button');
    this.menuButton.className = 'menu-button';
    this.menuButton.type = 'button';
    this.menuButton.setAttribute('aria-label', 'Menu');
    this.menuButton.innerHTML = '<span></span><span></span>';
    this.ranks = document.createElement('div');
    this.ranks.className = 'screen ranks-screen hidden';
    this.ranks.innerHTML = `
      <div class="panel">
        <h2>Leaderboard</h2>
        <div class="ranks-tabs">${LEADERBOARD_PERIODS.map((p) => `<button class="howto" type="button" data-period="${p}">${PERIOD_LABELS[p]}</button>`).join('')}</div>
        <ol class="ranks-list"></ol>
        <p class="ranks-note">Online matches only. The week starts on Monday (UTC).</p>
        <button class="play ranks-close" type="button">Back</button>
      </div>`;
    for (const p of LEADERBOARD_PERIODS) this.tap(this.ranks, `[data-period="${p}"]`, () => void this.showRanks(p));
    this.tap(this.ranks, '.ranks-close', () => {
      this.ranks.classList.add('hidden');
      this.start.classList.remove('hidden');
    });
    parent.append(this.start, this.death, this.pause, this.ranks, this.menuButton);

    const input = this.start.querySelector<HTMLInputElement>('.name');
    const form = this.start.querySelector<HTMLFormElement>('.play-form');
    const playButton = this.start.querySelector<HTMLButtonElement>('.play');
    const statusEl = this.start.querySelector<HTMLElement>('.online-status');
    const pointsEl = this.start.querySelector<HTMLElement>('.points-line');
    if (!input || !form || !playButton || !statusEl || !pointsEl) throw new Error('Start screen markup is missing');
    this.nameInput = input;
    this.playButton = playButton;
    this.statusEl = statusEl;
    this.pointsEl = pointsEl;
    try {
      this.nameInput.value = localStorage.getItem(NAME_KEY) ?? '';
    } catch {
      // Storage is blocked (sandboxed frame, private mode): start empty.
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!this.busy) this.play();
    });
    // Enter in the name field submits the form; a tap on Play comes through onTap.
    onTap(playButton, () => this.play());
    this.tap(this.start, '.learn', () => this.onTutorial?.());
    this.tap(this.start, '.mode', () => this.onMode?.());
    for (const panel of [this.start, this.pause]) {
      this.tap(panel, '.sound', () => this.onSound?.());
      this.tap(panel, '.vibrate', () => this.onVibrate?.());
      this.tap(panel, '.music', () => this.onMusic?.());
      this.tap(panel, '.controls', () => this.onControls?.());
    }
    onTap(this.menuButton, () => this.onPause?.());
    this.tap(this.pause, '.resume', () => this.onResume?.());
    this.tap(this.pause, '.leave', () => this.onLeave?.());
  }

  /** `onTap` for the element of `root` that matches `selector`. */
  private tap(root: HTMLElement, selector: string, handler: () => void): void {
    const el = root.querySelector<HTMLElement>(selector);
    if (el) onTap(el, handler);
  }

  /** The pause button, and Resume and Leave game in the pause menu. */
  setPauseHandlers(pause: () => void, resume: () => void, leave: () => void): void {
    this.onPause = pause;
    this.onResume = resume;
    this.onLeave = leave;
  }

  /** The pause menu. Online, the game does not stop, and the menu says so. */
  showPause(online: boolean): void {
    const title = this.pause.querySelector('.pause-title');
    if (title) title.textContent = online ? 'Menu' : 'Paused';
    const note = this.pause.querySelector<HTMLElement>('.pause-note');
    if (note) note.hidden = !online;
    this.pause.classList.remove('hidden');
  }

  hidePause(): void {
    this.pause.classList.add('hidden');
  }

  setSoundHandler(handler: () => void): void {
    this.onSound = handler;
  }

  /** The Music switch: each tap goes to the next song (and off). */
  setMusicHandler(handler: () => void): void {
    this.onMusic = handler;
  }

  /** Shows the song of the Music switch ('Off' for no music). */
  setMusic(label: string, on: boolean): void {
    for (const button of this.allOf('.music')) {
      button.textContent = `Music: ${label}`;
      button.setAttribute('aria-pressed', String(on));
    }
  }

  /** Shows the vibration switch (only on devices that can vibrate). */
  setVibrateHandler(handler: () => void): void {
    this.onVibrate = handler;
    for (const button of this.allOf('.vibrate')) button.hidden = false;
  }

  /** Shows the state of the sound and vibration switches. */
  setFeedback(sound: boolean, vibrate: boolean): void {
    this.setSwitch('.sound', 'Sound', sound);
    this.setSwitch('.vibrate', 'Vibrate', vibrate);
  }

  /** Shows the Controls switch (only on touch screens): each tap changes between joystick and swipe. */
  setControlsHandler(handler: () => void): void {
    this.onControls = handler;
    for (const button of this.allOf('.controls')) button.hidden = false;
  }

  /** Shows the touch steering on the Controls switch and in the help line of the start screen. */
  setControls(steering: Steering): void {
    for (const button of this.allOf('.controls')) button.textContent = `Controls: ${steeringLabel(steering)}`;
    const help = this.start.querySelector('.move-help');
    if (help) help.textContent = steering === 'swipe' ? 'Swipe anywhere: move' : 'Left thumb: move';
  }

  private setSwitch(selector: string, label: string, on: boolean): void {
    for (const button of this.allOf(selector)) {
      button.textContent = `${label}: ${on ? 'On' : 'Off'}`;
      button.setAttribute('aria-pressed', String(on));
    }
  }

  /** The buttons of the start screen and the pause menu that match `selector`. */
  private allOf(selector: string): HTMLButtonElement[] {
    return [this.start, this.pause].flatMap((panel) => [...panel.querySelectorAll<HTMLButtonElement>(selector)]);
  }

  /** Shows the Online / Solo switch (only when a server is set). */
  setModeHandler(handler: () => void): void {
    this.onMode = handler;
    const button = this.start.querySelector<HTMLButtonElement>('.mode');
    if (button) button.hidden = false;
  }

  /** "Menu" on the death screen (online: leave the room). */
  setMenuHandler(handler: () => void): void {
    this.onMenu = handler;
  }

  /** Online or solo play. */
  setOnline(online: boolean): void {
    this.online = online;
    const button = this.start.querySelector<HTMLButtonElement>('.mode');
    if (button) {
      button.textContent = online ? 'Online' : 'Solo';
      button.setAttribute('aria-pressed', String(online));
    }
    if (!online) this.setOnlineStatus(null);
    this.updatePlayLabel();
  }

  /** The points total and the best score of one life (start screen). Hidden until the first points. */
  /** Shows the Leaderboard button; `load` fetches one leaderboard (null: the server is not reachable). */
  setLeaderboardHandler(load: (period: LeaderboardPeriod) => Promise<LeaderboardResponse | null>): void {
    this.loadRanks = load;
    const open = this.start.querySelector<HTMLElement>('.ranks-open');
    if (!open) return;
    open.hidden = false;
    onTap(open, () => {
      this.start.classList.add('hidden');
      this.ranks.classList.remove('hidden');
      void this.showRanks(this.ranksPeriod);
    });
  }

  private async showRanks(period: LeaderboardPeriod): Promise<void> {
    this.ranksPeriod = period;
    for (const b of this.ranks.querySelectorAll<HTMLElement>('[data-period]')) b.setAttribute('aria-pressed', String(b.dataset.period === period));
    const list = this.ranks.querySelector<HTMLElement>('.ranks-list');
    if (!list || !this.loadRanks) return;
    list.innerHTML = '<li class="ranks-empty">Loading…</li>';
    const board = await this.loadRanks(period);
    if (this.ranksPeriod !== period) return;
    if (!board) {
      list.innerHTML = '<li class="ranks-empty">The server is not reachable.</li>';
      return;
    }
    const you = board.you;
    let html = board.top
      .map((r, i) => `<li${you && you.rank === i + 1 ? ' class="me"' : ''}><span class="rank">${i + 1}</span><span class="name">${escapeHtml(r.name)}</span><span class="pts">${formatPoints(r.points)}</span></li>`)
      .join('');
    if (you && you.rank > board.top.length) {
      html += `<li class="me"><span class="rank">${you.rank}</span><span class="name">You</span><span class="pts">${formatPoints(you.points)}</span></li>`;
    }
    list.innerHTML = html || '<li class="ranks-empty">No points yet. Play online to be the first!</li>';
  }

  setPoints(points: number, best: number): void {
    this.pointsEl.hidden = points <= 0;
    this.pointsEl.innerHTML = `<b>${formatPoints(points)}</b> points &middot; best life <b>${formatPoints(best)}</b>`;
  }

  /** A line over the buttons, for example "3 players online". */
  setOnlineStatus(text: string | null): void {
    this.statusEl.hidden = !text;
    this.statusEl.textContent = text ?? '';
  }

  /** While connecting: the Play button is off and says so. */
  setBusy(busy: boolean): void {
    this.busy = busy;
    this.playButton.disabled = busy;
    this.updatePlayLabel();
  }

  private updatePlayLabel(): void {
    this.playButton.textContent = this.busy ? 'Connecting…' : this.online ? 'Play online' : 'Play';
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
    this.ranks.classList.add('hidden');
    this.death.classList.add('hidden');
    this.pause.classList.add('hidden');
  }

  /**
   * The death screen: who killed you, the score of the life with its parts
   * (the stats that gave points, the biggest first) and the points total.
   */
  showDeath(info: DeathInfo, result: DeathScore): void {
    const rows = result.score.parts.map((p) => scoreRow(p.label, partValue(p), `+${formatPoints(p.points)}`));
    if (info.levels) rows.push(scoreRow('Level', `L${info.maxLevel}`, ''));
    this.death.innerHTML = `
      <div class="panel">
        ${
          info.cause === 'time'
            ? '<p class="absorbed">Time is up</p><h2>Match over</h2>'
            : `<p class="absorbed">${info.cause === 'crashed' ? 'Crashed by' : 'Absorbed by'}</p>
        <h2 style="color:${toCss(info.killerColor)}">${escapeHtml(info.killerName)}</h2>`
        }
        <p class="life-score">
          <span class="score-value">+${formatPoints(result.score.total)}</span><span class="score-unit">points</span>
          ${result.newBest ? '<span class="new-best">New best</span>' : ''}
        </p>
        ${rows.length > 0 ? `<ul class="score-parts">${rows.join('')}</ul>` : ''}
        <p class="score-total">${info.cause === 'time' ? 'This match' : 'Match so far'} <b>${formatPoints(result.match)}</b> · Total <b>${formatPoints(result.points)}</b></p>
        <button class="play again" type="button">Play again</button>
        ${this.onMenu ? '<div class="start-buttons"><button class="howto menu" type="button">Menu</button></div>' : ''}
      </div>`;
    this.tap(this.death, '.again', () => this.play());
    this.tap(this.death, '.menu', () => this.onMenu?.());
    this.start.classList.add('hidden');
    this.death.classList.remove('hidden');
  }
}
