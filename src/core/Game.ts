import { BotManager } from '../ai/BotController';
import type { Player } from '../entities/Player';
import { InputManager } from '../input/InputManager';
import { createCommand } from '../input/PlayerCommand';
import { LocalTransport } from '../networking/NetworkClient';
import { Renderer, type ViewTarget } from '../rendering/Renderer';
import { findCutterTarget } from '../systems/CombatSystem';
import { populateArena } from '../systems/SpawnSystem';
import { formatMass } from '../ui/format';
import { Hud } from '../ui/Hud';
import { Screens, type DeathInfo } from '../ui/Screens';
import type { GameEvent } from './Events';
import { createConfig, type GameConfig } from './GameConfig';
import { GameLoop } from './GameLoop';
import { applyOptions, type GameOptions } from './UrlOptions';
import { World } from './World';

type State = 'menu' | 'playing' | 'dead';

/**
 * Client-side game: connects the simulation, the bots, input, rendering and
 * the UI. The offline version runs the simulation locally through
 * LocalTransport; a networked version would swap in a WebSocket transport.
 */
export class Game {
  private readonly cfg: GameConfig;
  private readonly world: World;
  private readonly bots: BotManager;
  private readonly transport: LocalTransport;
  private readonly renderer: Renderer;
  private readonly hud: Hud;
  private readonly screens: Screens;
  private readonly input: InputManager;
  private readonly loop: GameLoop;
  private readonly root: HTMLElement;
  private readonly stage: HTMLElement;
  private readonly controls: HTMLElement;
  private readonly options: GameOptions;
  private readonly touch: boolean;

  private state: State = 'menu';
  private localId = -1;
  /** Local input, sent to the simulation through the transport each tick. */
  private readonly localCommand = createCommand();
  private spectateId = -1;
  private deathInfo: DeathInfo | null = null;
  private deathTimer = 0;
  private readonly view: ViewTarget = { x: 0, y: 0, halfHeight: 300 };
  private snapCamera = true;
  private orientationPaused = false;

  private debug: boolean;
  private fps = 60;
  private simMs = 0;
  private renderMs = 0;
  private tickSimMs = 0;

  constructor(root: HTMLElement, options: GameOptions) {
    this.root = root;
    this.options = options;
    this.debug = options.debug;
    this.cfg = createConfig();
    applyOptions(this.cfg, options);
    this.touch = window.matchMedia('(any-pointer: coarse)').matches;
    root.classList.toggle('touch', this.touch);

    this.world = new World(this.cfg);
    this.bots = new BotManager(this.world);
    this.transport = new LocalTransport(this.world);
    this.renderer = new Renderer(this.cfg);

    this.stage = document.createElement('div');
    this.stage.id = 'stage';
    const ui = document.createElement('div');
    ui.id = 'ui';
    this.controls = document.createElement('div');
    this.controls.id = 'controls';
    const joystickZone = document.createElement('div');
    joystickZone.id = 'joystick-zone';
    const buttons = document.createElement('div');
    buttons.id = 'buttons';
    this.controls.append(joystickZone, buttons);
    root.append(this.stage, ui);
    this.hud = new Hud(ui, this.cfg);
    ui.appendChild(this.controls);
    this.screens = new Screens(ui, this.touch);
    this.input = new InputManager(this.stage, joystickZone, buttons);

    this.loop = new GameLoop(
      this.cfg.simulation.tickRate,
      this.cfg.simulation.maxStepsPerFrame,
      (dt) => this.tick(dt),
      (alpha, frameDt) => this.frame(alpha, frameDt),
    );

    this.world.killListeners.push((victim, killer) => this.onKill(victim, killer));
    this.world.profiler = (_phase, ms) => {
      this.tickSimMs += ms;
    };
  }

  async init(): Promise<void> {
    const dpr = this.options.dpr ?? Math.min(window.devicePixelRatio || 1, 3);
    await this.renderer.init(this.stage, dpr);
    populateArena(this.world);
    this.bots.spawnBots(this.cfg.bots.count);

    this.screens.setPlayHandler((name) => this.play(name));
    this.screens.showStart();
    this.setState('menu');

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.loop.stop();
        this.input.reset();
      } else {
        this.loop.start();
      }
    });
    const portrait = window.matchMedia('(orientation: portrait)');
    const updateOrientation = (): void => {
      this.orientationPaused = this.touch && portrait.matches;
      if (this.orientationPaused) this.input.reset();
    };
    portrait.addEventListener('change', updateOrientation);
    updateOrientation();
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Backquote') this.debug = !this.debug;
    });

    this.loop.start();
  }

  private setState(state: State): void {
    this.state = state;
    this.root.dataset.state = state;
    this.hud.setVisible(state === 'playing');
  }

  private play(name: string): void {
    const old = this.world.getPlayer(this.localId);
    if (old) this.world.removePlayer(old);
    this.input.reset();
    const p = this.transport.join(name);
    this.localId = p.id;
    this.deathInfo = null;
    this.snapCamera = true;
    this.screens.hideAll();
    this.setState('playing');
  }

  private onKill(victim: Player, killer: Player): void {
    if (victim.id !== this.localId) return;
    this.deathInfo = {
      killerName: killer.name,
      maxMass: victim.stats.maxMass,
      maxLevel: victim.stats.maxLevel,
      kills: victim.stats.kills,
      timeAlive: this.world.time - victim.stats.spawnTime,
    };
    this.deathTimer = 1.1;
    this.spectateId = killer.id;
    this.localId = -1;
    this.input.reset();
    this.setState('dead');
  }

  // ------------------------------------------------------------------ loop

  private tick(dt: number): void {
    if (this.orientationPaused) return;
    const local = this.world.getPlayer(this.localId);
    if (local && this.state === 'playing') {
      const cam = this.renderer.camera;
      const screen = {
        x: cam.worldToScreenX(local.x),
        y: cam.worldToScreenY(local.y),
        radius: local.radius * cam.zoom,
      };
      this.input.writeCommand(this.localCommand, screen, Math.min(cam.viewWidth, cam.viewHeight));
      this.transport.sendCommand(local.id, this.localCommand);
    }
    this.bots.update(dt);
    this.tickSimMs = 0;
    this.transport.step();
    this.simMs += (this.tickSimMs - this.simMs) * 0.1;
  }

  private frame(alpha: number, frameDt: number): void {
    const world = this.world;
    const events = world.drainEvents();
    this.handleUiEvents(events);
    this.renderer.handleEvents(events, world);

    const effAlpha = this.orientationPaused ? 1 : alpha;
    const local = world.getPlayer(this.localId) ?? null;
    this.updateView(local, effAlpha);

    const t0 = performance.now();
    this.renderer.render(world, effAlpha, frameDt, this.localId, this.view);
    this.renderMs += (performance.now() - t0 - this.renderMs) * 0.1;
    this.view.snap = false;

    this.hud.update(world, local, frameDt);
    if (local) this.updateControls(local);

    if (this.state === 'dead' && this.deathInfo && this.deathTimer > 0) {
      this.deathTimer -= frameDt;
      if (this.deathTimer <= 0) this.screens.showDeath(this.deathInfo);
    }

    if (frameDt > 0) this.fps += (1 / frameDt - this.fps) * 0.05;
    if (this.debug) {
      const stats = this.renderer.stats;
      this.hud.setDebug(
        `${this.fps.toFixed(0)} fps | render ${this.renderMs.toFixed(1)} ms | sim ${this.simMs.toFixed(2)} ms/tick | ` +
          `entities ${world.entities.length} | players ${world.players.length} | drawn ${stats.neutralsDrawn}+${stats.playersDrawn}`,
      );
    } else {
      this.hud.setDebug(null);
    }
  }

  private updateView(local: Player | null, alpha: number): void {
    const cam = this.renderer.camera;
    let target: Player | null = local;
    let zoomOut = 1;
    if (!target) {
      // Spectate: the killer after a death, otherwise the heaviest player.
      zoomOut = 1.25;
      target = this.world.getPlayer(this.spectateId) ?? null;
      if (!target) {
        for (const p of this.world.players) if (!target || p.mass > target.mass) target = p;
        if (target) this.spectateId = target.id;
      }
    }
    if (target) {
      this.view.x = target.prevX + (target.x - target.prevX) * alpha;
      this.view.y = target.prevY + (target.y - target.prevY) * alpha;
      this.view.halfHeight = cam.halfHeightForMass(target.mass) * zoomOut;
    }
    if (this.snapCamera) {
      this.view.snap = true;
      this.snapCamera = false;
    }
  }

  private updateControls(local: Player): void {
    const cfg = this.cfg;
    const controls = this.input.controls;
    const hasTarget = local.cutterCooldown <= 0 && findCutterTarget(this.world, local) !== null;
    controls.setCooldown('cutter', local.cutterCooldown / cfg.massCutter.cooldown, hasTarget);
    controls.setCooldown('repulse', local.repulseCooldown / cfg.repulsion.cooldown, local.repulseCooldown <= 0);
    controls.setCooldown('magnet', 0, local.magnets > 0 && local.magnetTimer <= 0);
    controls.setMagnetCount(local.magnets, local.magnetTimer / cfg.magnet.duration);
    controls.setBoostState(local.boosting, local.mass > cfg.mass.min + cfg.boost.minMassToStart);
  }

  private handleUiEvents(events: readonly GameEvent[]): void {
    const id = this.localId;
    if (id < 0) return;
    for (const e of events) {
      switch (e.type) {
        case 'compress':
          if (e.playerId === id) this.hud.toast(`Compressed! Level ${e.level}`, 2.2);
          break;
        case 'cutMiss':
          if (e.playerId === id) this.hud.toast('No larger player in cutter range', 1.2);
          break;
        case 'cut':
          if (e.attackerId === id) this.hud.toast(`Cut ${formatMass(e.amount)} mass`, 1.2);
          else if (e.targetId === id) this.hud.toast(`You lost ${formatMass(e.amount)} mass`, 1.2);
          break;
        case 'playerKilled':
          if (e.killerId === id) this.hud.toast(`Absorbed ${e.victimName}`, 1.6);
          break;
        case 'powerUp':
          if (e.playerId === id) this.hud.toast('Magnet collected', 1.2);
          break;
        case 'magnetOn':
          if (e.playerId === id) this.hud.toast('Magnet: double gravity', 1.4);
          break;
        default:
          break;
      }
    }
  }
}
