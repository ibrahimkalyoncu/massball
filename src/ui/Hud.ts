import type { GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import type { Player } from '../entities/Player';
import { compressionProgress, thresholdForLevel } from '../physics/MassModel';
import { levelColor, textOn, toCss } from '../rendering/Colors';
import { escapeHtml, formatMass } from './format';

/** Tone of a short message: the color of its frame. */
export type ToastTone = 'info' | 'good' | 'bad' | 'level';

/**
 * DOM HUD: mass and compression level (top left), leaderboard (top right),
 * short messages (top center) and an optional debug line.
 */
export class Hud {
  private readonly root: HTMLElement;
  private readonly massEl: HTMLElement;
  private readonly dotEl: HTMLElement;
  private readonly levelEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly nextEl: HTMLElement;
  private readonly regroupEl: HTMLElement;
  private readonly regroupFillEl: HTMLElement;
  private readonly stoneEl: HTMLElement;
  private readonly stoneFillEl: HTMLElement;
  private readonly boardEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly debugEl: HTMLElement;
  private boardTimer = 0;
  private toastTimer = 0;
  private lastBoard = '';

  constructor(parent: HTMLElement, private readonly cfg: GameConfig) {
    this.root = document.createElement('div');
    this.root.id = 'hud';
    this.root.innerHTML = `
      <div class="hud-stats">
        <div class="hud-mass"><span class="dot"></span><span class="value">100</span><span class="unit">mass</span></div>
        <div class="hud-level">
          <span class="chip">L0</span>
          <span class="bar"><span class="fill"></span></span>
          <span class="next"></span>
        </div>
        <div class="hud-regroup"><span>Regrouping</span><span class="bar"><span class="fill"></span></span></div>
        <div class="hud-stone"><span>Stone</span><span class="bar"><span class="fill"></span></span></div>
      </div>
      <ol class="hud-board"></ol>
      <div class="hud-toast"></div>
      <div class="hud-debug"></div>`;
    parent.appendChild(this.root);
    const q = <T extends HTMLElement>(sel: string): T => {
      const el = this.root.querySelector<T>(sel);
      if (!el) throw new Error(`HUD element ${sel} is missing`);
      return el;
    };
    this.massEl = q('.hud-mass .value');
    this.dotEl = q('.hud-mass .dot');
    this.levelEl = q('.hud-level .chip');
    this.progressEl = q('.hud-level .fill');
    this.nextEl = q('.hud-level .next');
    this.regroupEl = q('.hud-regroup');
    this.regroupFillEl = q('.hud-regroup .fill');
    this.stoneEl = q('.hud-stone');
    this.stoneFillEl = q('.hud-stone .fill');
    this.boardEl = q('.hud-board');
    this.toastEl = q('.hud-toast');
    this.debugEl = q('.hud-debug');
  }

  setVisible(stats: boolean): void {
    this.root.classList.toggle('playing', stats);
  }

  update(world: World, local: Player | null, dt: number): void {
    if (local) {
      const cfg = this.cfg;
      const level = local.compressionLevel;
      const lc = levelColor(level, world.time);
      const color = toCss(lc);
      this.dotEl.style.background = toCss(local.color);
      this.massEl.textContent = formatMass(local.mass);
      this.levelEl.textContent = `L${level}`;
      this.levelEl.style.background = color;
      this.levelEl.style.color = toCss(textOn(lc));
      const progress = compressionProgress(local.mass, level, cfg);
      this.progressEl.style.width = `${(progress * 100).toFixed(1)}%`;
      this.progressEl.style.background = color;
      this.nextEl.textContent = formatMass(thresholdForLevel(level + 1, cfg));
      const regrouping = local.regroupTimer > 0;
      this.regroupEl.classList.toggle('visible', regrouping);
      if (regrouping) {
        this.regroupFillEl.style.width = `${((local.regroupTimer / cfg.shatter.regroupTime) * 100).toFixed(1)}%`;
      }
      const stone = local.stoneTimer > 0;
      this.stoneEl.classList.toggle('visible', stone);
      this.stoneEl.classList.toggle('ending', stone && local.stoneTimer < 1.5);
      if (stone) {
        this.stoneFillEl.style.width = `${(Math.min(1, local.stoneTimer / cfg.stone.duration) * 100).toFixed(1)}%`;
      }
    } else {
      this.regroupEl.classList.remove('visible');
      this.stoneEl.classList.remove('visible');
    }

    this.boardTimer -= dt;
    if (this.boardTimer <= 0) {
      this.boardTimer = 0.25;
      this.renderBoard(world, local);
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.remove('visible');
    }
  }

  private renderBoard(world: World, local: Player | null): void {
    const sorted = [...world.players].sort((a, b) => b.mass - a.mass);
    const top = sorted.slice(0, 8);
    let html = top
      .map((p, i) => {
        const me = local && p.id === local.id ? ' class="me"' : '';
        return `<li${me}><span class="rank">${i + 1}</span>${dot(p)}<span class="name">${escapeHtml(p.name)}</span><span class="mass">${formatMass(p.mass)}</span></li>`;
      })
      .join('');
    if (local && !top.includes(local)) {
      const rank = sorted.indexOf(local) + 1;
      if (rank > 0) {
        html += `<li class="me"><span class="rank">${rank}</span>${dot(local)}<span class="name">${escapeHtml(local.name)}</span><span class="mass">${formatMass(local.mass)}</span></li>`;
      }
    }
    if (html !== this.lastBoard) {
      this.boardEl.innerHTML = html;
      this.lastBoard = html;
    }
  }

  toast(text: string, seconds = 1.8, tone: ToastTone = 'info'): void {
    this.toastEl.textContent = text;
    this.toastEl.dataset.tone = tone;
    this.toastEl.classList.add('visible');
    this.toastTimer = seconds;
  }

  setDebug(text: string | null): void {
    this.debugEl.style.display = text ? 'block' : 'none';
    if (text) this.debugEl.textContent = text;
  }
}

function dot(p: Player): string {
  return `<span class="dot" style="background:${toCss(p.color)}"></span>`;
}
