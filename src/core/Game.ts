import { BotManager } from '../ai/BotController';
import { FeedbackPlanner, type LocalView } from '../audio/FeedbackPlanner';
import type { MusicMood } from '../audio/Music';
import { musicLabel, nextMusic, type MusicChoice } from '../audio/MusicScore';
import { Sound } from '../audio/Sound';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { InputManager } from '../input/InputManager';
import { clearCommand, createCommand } from '../input/PlayerCommand';
import { savedSteering, saveSteering, type Steering } from '../input/Steering';
import { fetchLeaderboard } from '../networking/Leaderboard';
import { LocalTransport } from '../networking/LocalTransport';
import { ConnectionError, fetchOnlineCount, OnlineSession } from '../networking/OnlineSession';
import { deathInfo, deathStats } from '../networking/Protocol';
import { serverAddress } from '../networking/ServerAddress';
import { Renderer, type ViewTarget } from '../rendering/Renderer';
import { getCompressionLevel } from '../physics/MassModel';
import { refreshPlayerDerived } from '../systems/CompressionSystem';
import { matchOver, nextMatch, startMatch } from '../systems/MatchSystem';
import { populateArena } from '../systems/SpawnSystem';
import { TutorialScript, tutorialConfig } from '../tutorial/TutorialScript';
import { formatMass } from '../ui/format';
import { Hud, type ToastTone } from '../ui/Hud';
import { listNames, t } from '../ui/i18n';
import { Screens, type DeathInfo, type DeathScore } from '../ui/Screens';
import { TutorialOverlay } from '../ui/TutorialOverlay';
import type { GameEvent, KillCause } from './Events';
import { createConfig, type GameConfig } from './GameConfig';
import { GameLoop } from './GameLoop';
import { safeToSwitch, type GameMoment, type LiveUpdater } from './LiveUpdate';
import { onBackButton } from './Platform';
import { scoreLife } from './Score';
import { applyOptions, type GameOptions } from './UrlOptions';
import { World } from './World';

type State = 'menu' | 'playing' | 'dead' | 'tutorial';

// The storage key keeps the old name (Massball): saved data stays after the rename.
const TUTORIAL_KEY = 'massball.tutorial';

function tutorialSeen(): boolean {
  try {
    return localStorage.getItem(TUTORIAL_KEY) === 'done';
  } catch {
    return false;
  }
}

function markTutorialSeen(): void {
  try {
    localStorage.setItem(TUTORIAL_KEY, 'done');
  } catch {
    // Private mode: the tutorial shows again next time. That is fine.
  }
}

/** The Online / Solo switch of the start screen. Online is the default when a server is set. */
const MODE_KEY = 'massball.mode';

function savedOnline(): boolean {
  try {
    return localStorage.getItem(MODE_KEY) !== 'solo';
  } catch {
    return true;
  }
}

function saveOnline(on: boolean): void {
  try {
    localStorage.setItem(MODE_KEY, on ? 'online' : 'solo');
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
}

/** The points total of all lives (the shop will use it) and the best score of one life. */
const POINTS_KEY = 'massball.points';
const BEST_SCORE_KEY = 'massball.bestScore';

function loadCount(key: string): number {
  try {
    const v = Number(localStorage.getItem(key));
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  } catch {
    return 0;
  }
}

const PLAYER_KEY = 'massball.playerKey';

/**
 * The key of this device for the leaderboards: random, made once and kept.
 * The server keeps the points of each key (no account, no personal data).
 */
function playerKey(): string {
  try {
    const saved = localStorage.getItem(PLAYER_KEY);
    if (saved && /^[A-Za-z0-9-]{8,64}$/.test(saved)) return saved;
    const key = crypto.randomUUID();
    localStorage.setItem(PLAYER_KEY, key);
    return key;
  } catch {
    return '';
  }
}

function saveCount(key: string, value: number): void {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    // Private mode: the points last until the page closes.
  }
}

/**
 * Client-side game: connects the simulation, the bots, input, rendering and
 * the UI. Solo play runs the simulation locally through LocalTransport.
 * Online play shows the server's arena through an OnlineSession: the input
 * goes to the server and the world on screen is a RemoteWorld copy.
 */
export class Game {
  private readonly cfg: GameConfig;
  /** The world on screen: the arena, or the practice world of the tutorial. */
  private world: World;
  private transport: LocalTransport;
  private readonly arena: World;
  private readonly arenaTransport: LocalTransport;
  private readonly bots: BotManager;
  private tutorial: TutorialScript | null = null;
  /** The scene count of the tutorial at the last frame: a new scene clears the effects of the scene before. */
  private tutorialScene = 0;
  /** How many times the fire rule was shown in a toast. */
  private fireHints = 0;
  private readonly tutorialOverlay: TutorialOverlay;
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
  /** Touch steering (the Controls switch). Without a touch screen it stays 'joystick'. */
  private steering: Steering = 'joystick';
  private readonly sound = new Sound();
  private readonly feedback = new FeedbackPlanner();
  private readonly feedbackView: LocalView = {
    id: -1,
    mass: 0,
    visible: (x, y, r) => this.renderer.camera.circleVisible(x, y, r, 40),
  };
  /** The boost state of the last frame: a new boost makes a whoosh. */
  private wasBoosting = false;
  /** The multiplayer server, or null (solo only). */
  private readonly server: string | null;
  private online: OnlineSession | null = null;
  private onlineMode = false;
  private connecting = false;
  /** The compression levels of solo play (config), kept while the online room decides. */
  private offlineLevels = false;
  private lastAspect = 0;

  private state: State = 'menu';
  private localId = -1;
  /** Local input, sent to the simulation through the transport each tick. */
  private readonly localCommand = createCommand();
  private spectateId = -1;
  private deathInfo: DeathInfo | null = null;
  private deathScore: DeathScore | null = null;
  /** Solo: the local player died in this step; the death info comes after the step. */
  private pendingDeath: { victim: Player; killer: Player; cause: KillCause } | null = null;
  private points = loadCount(POINTS_KEY);
  private bestScore = loadCount(BEST_SCORE_KEY);
  /** The points of the earlier lives in match `matchId` of the world the player plays in (systems/MatchSystem). */
  private matchPoints = 0;
  private matchId = -1;
  private readonly playerKey = playerKey();
  private deathTimer = 0;
  private readonly view: ViewTarget = { x: 0, y: 0, halfHeight: 300 };
  private snapCamera = true;
  private orientationPaused = false;
  /** The pause menu is open. Solo play stops meanwhile; online play goes on. */
  private menuOpen = false;
  /** Live updates of the web part (iOS app only, core/LiveUpdate). */
  private updates: LiveUpdater | null = null;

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
    this.server = serverAddress(options.server);
    this.onlineMode = this.server !== null && savedOnline();
    this.touch = window.matchMedia('(any-pointer: coarse)').matches;
    root.classList.toggle('touch', this.touch);

    this.arena = new World(this.cfg);
    startMatch(this.arena);
    this.world = this.arena;
    this.bots = new BotManager(this.arena);
    this.arenaTransport = new LocalTransport(this.arena);
    this.transport = this.arenaTransport;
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
    this.tutorialOverlay = new TutorialOverlay(ui, this.touch);
    this.input = new InputManager(this.stage, joystickZone, buttons);

    this.loop = new GameLoop(
      this.cfg.simulation.tickRate,
      this.cfg.simulation.maxStepsPerFrame,
      (dt) => this.tick(dt),
      (alpha, frameDt) => this.frame(alpha, frameDt),
    );

    this.arena.killListeners.push((victim, killer, cause) => this.onKill(victim, killer, cause));
    if (options.debug) {
      // Inspection from the browser console on a test device (?debug only).
      const game = this;
      (window as unknown as { massquishy: unknown }).massquishy = {
        get world(): World {
          return game.world;
        },
        game,
      };
    }
    this.arena.profiler = this.profile;
  }

  async init(): Promise<void> {
    // Phones draw at 2x at most: their 3x screens cost 2.25 times the pixels for little visible gain, and heat.
    const dpr = this.options.dpr ?? Math.min(window.devicePixelRatio || 1, this.touch ? 2 : 3);
    await this.renderer.init(this.stage, dpr);
    populateArena(this.world);
    this.bots.spawnBots(this.cfg.bots.count);

    this.screens.setPlayHandler((name) => this.play(name));
    this.screens.setTutorialHandler(() => this.startTutorial());
    if (this.server) this.screens.setModeHandler(() => this.setOnlineMode(!this.onlineMode));
    const server = this.server;
    if (server) this.screens.setLeaderboardHandler((period) => fetchLeaderboard(server, period, this.playerKey));
    this.screens.setOnline(this.onlineMode);
    this.screens.setMenuHandler(() => this.toMenu());
    this.screens.setPauseHandlers(
      () => this.openMenu(),
      () => this.closeMenu(),
      () => this.leaveGame(),
    );
    onBackButton(() => {
      if (this.menuOpen) this.closeMenu();
      else if (this.state === 'playing') this.openMenu();
      else if (this.state === 'tutorial') this.endTutorial();
      else return false;
      return true;
    });
    this.screens.setSoundHandler(() => this.setSound(!this.sound.soundOn));
    this.screens.setMusicHandler(() => this.setMusic(nextMusic(this.sound.musicChoice)));
    this.showMusic();
    if (this.sound.canVibrate) this.screens.setVibrateHandler(() => this.setVibrate(!this.sound.vibrateOn));
    this.screens.setFeedback(this.sound.soundOn, this.sound.vibrateOn);
    if (this.touch) {
      this.screens.setControlsHandler(() => this.toggleSteering());
      this.setSteering(savedSteering());
    }
    this.screens.setPoints(this.points, this.bestScore);
    this.tutorialOverlay.setHandlers(
      () => this.endTutorial(),
      () => this.endTutorial(),
    );
    if (this.options.tutorial || !tutorialSeen()) {
      this.startTutorial();
    } else {
      this.setState('menu');
      this.showStart();
    }

    document.addEventListener('visibilitychange', () => {
      this.sound.setHidden(document.hidden);
      if (document.hidden) {
        // Back in the game, the player decides when it goes on.
        this.openMenu();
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
      if (e.code === 'Escape' && !e.repeat) {
        if (this.menuOpen) this.closeMenu();
        else this.openMenu();
      }
      // M: sound on or off (not while the player types a name).
      if (e.code === 'KeyM' && !e.repeat && !(e.target instanceof HTMLInputElement)) {
        this.setSound(!this.sound.soundOn);
        if (this.state === 'playing' || this.state === 'tutorial') this.hud.toast(this.sound.soundOn ? t('soundOn') : t('soundOff'), 1.2);
      }
    });

    this.loop.start();
  }

  /**
   * iOS app: live updates of the web part. The game looks for a new bundle
   * at its natural breaks and switches to a downloaded one only at a safe
   * moment (never during a life or the tutorial, or while the player types).
   */
  setLiveUpdates(updates: LiveUpdater): void {
    this.updates = updates;
    updates.watch(() => safeToSwitch(this.moment()));
  }

  /** Where the game is, for live updates. */
  private moment(): GameMoment {
    return { state: this.state, typing: document.activeElement instanceof HTMLInputElement };
  }

  /**
   * The player goes to a new life or to the start screen: a downloaded live
   * update loads now ("Updating…", then the start screen of the new bundle).
   * False when there is none: the caller goes on. When the switch fails,
   * `retry` runs (the downloaded bundle is gone then, so the caller goes on).
   */
  private switchBundle(retry: () => void): boolean {
    const updates = this.updates;
    if (!updates?.hasReady) return false;
    void updates.applyReady().then((switched) => {
      if (!switched) retry();
    });
    return true;
  }

  private readonly profile = (_phase: string, ms: number): void => {
    this.tickSimMs += ms;
  };

  private setState(state: State): void {
    this.state = state;
    if (state !== 'playing' && this.menuOpen) {
      this.menuOpen = false;
      this.screens.hidePause();
    }
    this.updateFrameLimit();
    this.root.dataset.state = state;
    this.hud.setVisible(state === 'playing' || state === 'tutorial');
  }

  /** 60 fps while playing; behind the start, pause and death screens 30 fps is enough. */
  private updateFrameLimit(): void {
    const active = (this.state === 'playing' && !this.menuOpen) || this.state === 'tutorial';
    this.loop.maxFps = active ? 60 : 30;
  }

  /** True while solo play waits: the pause menu is open, or a phone is held upright. */
  private get simPaused(): boolean {
    return this.orientationPaused || (this.menuOpen && !this.online);
  }

  /** The pause menu (pause button, Esc, Android back, or the app went to the background). */
  private openMenu(): void {
    if (this.state !== 'playing' || this.menuOpen) return;
    this.menuOpen = true;
    this.input.reset();
    this.screens.showPause(this.online !== null);
    this.updateFrameLimit();
  }

  private closeMenu(): void {
    if (!this.menuOpen) return;
    this.menuOpen = false;
    this.input.reset();
    this.screens.hidePause();
    this.updateFrameLimit();
  }

  /** "Leave game" in the pause menu: back to the start screen (online: leave the room). */
  private leaveGame(): void {
    if (this.switchBundle(() => this.leaveGame())) return;
    this.closeMenu();
    if (this.online) {
      this.leaveOnline(null);
      return;
    }
    const local = this.world.getPlayer(this.localId);
    if (local) this.world.removePlayer(local);
    this.localId = -1;
    this.spectateId = -1;
    this.deathInfo = null;
    this.deathScore = null;
    this.setState('menu');
    this.showStart();
  }

  /** The playable tutorial in its own practice world; the arena waits meanwhile. */
  private startTutorial(): void {
    this.input.reset();
    const script = new TutorialScript(tutorialConfig(this.cfg));
    script.world.profiler = this.profile;
    this.tutorial = script;
    this.tutorialScene = script.scenes;
    this.switchWorld(script.world);
    this.localId = script.localId;
    this.screens.hideAll();
    this.tutorialOverlay.show();
    this.setState('tutorial');
  }

  /** Skip or the end of the tutorial: back to the start screen of the arena. */
  private endTutorial(): void {
    markTutorialSeen();
    if (this.switchBundle(() => this.endTutorial())) return;
    this.tutorial = null;
    this.tutorialOverlay.hide();
    this.input.reset();
    this.switchWorld(this.arena);
    this.localId = -1;
    this.spectateId = -1;
    this.setState('menu');
    this.showStart();
  }

  /** The start screen; online, with the number of players in the room. */
  private showStart(): void {
    this.screens.showStart();
    const server = this.server;
    if (!server || !this.onlineMode) return;
    void fetchOnlineCount(server).then((n) => {
      if (!this.onlineMode || this.state !== 'menu') return;
      this.screens.setOnlineStatus(n === null ? t('status.offline') : n === 0 ? t('status.nobody') : n === 1 ? t('status.one') : t('status.many', { n }));
    });
  }

  private setOnlineMode(on: boolean): void {
    this.onlineMode = on && this.server !== null;
    saveOnline(this.onlineMode);
    this.screens.setOnline(this.onlineMode);
    if (this.state === 'menu') this.showStart();
  }

  /** "Menu" on the death screen: back to the start screen (online: leave the room). */
  private toMenu(): void {
    if (this.switchBundle(() => this.toMenu())) return;
    if (this.online) {
      this.leaveOnline(null);
      return;
    }
    this.localId = -1;
    this.deathInfo = null;
    this.deathScore = null;
    this.setState('menu');
    this.showStart();
  }

  private switchWorld(world: World): void {
    this.world = world;
    this.transport = world === this.arena ? this.arenaTransport : new LocalTransport(world);
    this.renderer.clearWorldState();
    this.snapCamera = true;
  }

  private play(name: string): void {
    if (this.switchBundle(() => this.play(name))) return;
    if (this.online) {
      this.joinOnline(name);
      return;
    }
    if (this.onlineMode && this.server) {
      void this.startOnline(this.server, name);
      return;
    }
    this.playOffline(name);
  }

  private playOffline(name: string): void {
    const old = this.world.getPlayer(this.localId);
    if (old) this.world.removePlayer(old);
    this.input.reset();
    const p = this.transport.join(name);
    p.banked = this.joinMatch(this.arena);
    this.localId = p.id;
    this.deathInfo = null;
    this.deathScore = null;
    this.snapCamera = true;
    this.screens.hideAll();
    this.setState('playing');
  }

  private viewAspect(): number {
    const cam = this.renderer.camera;
    return cam.viewWidth / Math.max(1, cam.viewHeight);
  }

  /** Connects to the online room and joins it. If that fails, the game starts solo. */
  private async startOnline(server: string, name: string): Promise<void> {
    if (this.connecting) return;
    this.connecting = true;
    this.screens.setBusy(true);
    let session: OnlineSession;
    try {
      session = await OnlineSession.connect(server, this.cfg, this.viewAspect());
    } catch (err) {
      // A server with a newer protocol: the iOS app switches to a new bundle if there is one (the page reloads).
      if (err instanceof ConnectionError && err.newVersion && (await this.updates?.updateForServer())) return;
      this.connecting = false;
      this.screens.setBusy(false);
      if (this.state !== 'menu' && this.state !== 'dead') return;
      const text = err instanceof ConnectionError ? err.message : t('err.unreachable');
      this.playOffline(name);
      this.hud.toast(t('playingSolo', { text }), 3, 'bad');
      return;
    }
    this.connecting = false;
    this.screens.setBusy(false);
    if (this.state !== 'menu' && this.state !== 'dead') {
      // The tutorial started while it connected.
      session.close();
      return;
    }
    this.offlineLevels = this.cfg.compression.enabled;
    this.cfg.compression.enabled = session.levels;
    session.onClose = (reason, newVersion) => {
      const updates = newVersion ? this.updates : null;
      if (!updates) {
        this.leaveOnline(reason);
        return;
      }
      // A server with a newer protocol: the iOS app switches to a new bundle if there is one, else it says why.
      this.leaveOnline(null);
      void updates.updateForServer().then((switched) => {
        if (!switched) this.hud.toast(reason, 2.6, 'bad');
      });
    };
    session.remote.onDied = (killerId, info) => this.died(info, killerId);
    this.online = session;
    this.lastAspect = this.viewAspect();
    this.world = session.remote.world;
    this.renderer.clearWorldState();
    this.joinOnline(name);
  }

  private joinOnline(name: string): void {
    const session = this.online;
    if (!session) return;
    this.input.reset();
    this.joinMatch(this.world);
    session.join(name, this.playerKey);
    this.localId = -1;
    this.spectateId = -1;
    this.deathInfo = null;
    this.deathScore = null;
    this.snapCamera = true;
    this.screens.hideAll();
    this.setState('playing');
  }

  /** Back to the solo arena and the start screen; `reason` says why when the connection ended. */
  private leaveOnline(reason: string | null): void {
    const session = this.online;
    if (!session) return;
    this.online = null;
    session.onClose = null;
    session.remote.onDied = null;
    session.close();
    this.setLevels(this.offlineLevels);
    this.switchWorld(this.arena);
    this.input.reset();
    this.localId = -1;
    this.spectateId = -1;
    this.deathInfo = null;
    this.deathScore = null;
    this.setState('menu');
    this.showStart();
    if (reason) this.hud.toast(reason, 2.6, 'bad');
  }

  private setSound(on: boolean): void {
    this.sound.setSound(on);
    this.screens.setFeedback(this.sound.soundOn, this.sound.vibrateOn);
  }

  private setMusic(choice: MusicChoice): void {
    this.sound.setMusic(choice);
    this.showMusic();
  }

  private showMusic(): void {
    const choice = this.sound.musicChoice;
    this.screens.setMusic(musicLabel(choice), choice !== 'off');
  }

  /** Calm music behind the start and death screens, full while playing, muffled in the pause menu. */
  private get musicMood(): MusicMood {
    if (this.state === 'tutorial') return 'play';
    if (this.state !== 'playing') return 'menu';
    return this.menuOpen ? 'paused' : 'play';
  }

  private setVibrate(on: boolean): void {
    this.sound.setVibrate(on);
    this.screens.setFeedback(this.sound.soundOn, this.sound.vibrateOn);
  }

  /** The Controls switch: joystick or swipe steering. The choice is saved. */
  private toggleSteering(): void {
    this.setSteering(this.steering === 'swipe' ? 'joystick' : 'swipe');
    saveSteering(this.steering);
  }

  private setSteering(steering: Steering): void {
    this.steering = steering;
    this.input.setSteering(steering);
    this.screens.setControls(steering);
    this.tutorialOverlay.setSteering(steering);
  }

  /** Turns the compression levels on or off in the running arena (back from an online room). */
  private setLevels(on: boolean): void {
    this.cfg.compression.enabled = on;
    for (const p of this.arena.players) {
      p.compressionLevel = getCompressionLevel(p.mass, this.cfg);
      refreshPlayerDerived(this.arena, p);
    }
  }

  /**
   * A kill in the solo arena (only the arena: the tutorial has its own world,
   * so a death there gives no points). It comes inside the step; the death
   * info waits for the end of the step (finishDeath), when the life stats of
   * the step are complete.
   */
  private onKill(victim: Player, killer: Player, cause: KillCause): void {
    if (victim.id !== this.localId || this.online) return;
    this.pendingDeath = { victim, killer, cause };
  }

  /** A new life in the match of `world`: returns the points of the earlier lives in it (0 in a new match). */
  private joinMatch(world: World): number {
    if (this.matchId !== world.matchId) {
      this.matchId = world.matchId;
      this.matchPoints = 0;
    }
    return this.matchPoints;
  }

  /** Solo: the time of the match is up. The local life ends (scored as a death), and the next match starts. */
  private checkMatch(): void {
    if (this.online || this.tutorial || !matchOver(this.arena)) return;
    const p = this.arena.getPlayer(this.localId);
    if (p) this.died(deathInfo(this.arena, p, p, 'time'), -1);
    nextMatch(this.arena);
  }

  private finishDeath(): void {
    const d = this.pendingDeath;
    if (!d) return;
    this.pendingDeath = null;
    this.died(deathInfo(this.arena, d.victim, d.killer, d.cause), d.killer.id);
  }

  /**
   * The local player died: score the life and add it to the points total,
   * spectate the killer, then show the death screen. Online the stats come
   * from the server; the score is computed here with the same function and config.
   */
  private died(info: DeathInfo, killerId: number): void {
    this.sound.play(this.feedback.death());
    this.closeMenu();
    const score = scoreLife(deathStats(info), this.cfg.score);
    // Read the saved values again: another tab of the game can have added points.
    this.bestScore = Math.max(this.bestScore, loadCount(BEST_SCORE_KEY));
    const newBest = score.total > this.bestScore;
    this.points = Math.max(this.points, loadCount(POINTS_KEY)) + score.total;
    saveCount(POINTS_KEY, this.points);
    if (newBest) {
      this.bestScore = score.total;
      saveCount(BEST_SCORE_KEY, this.bestScore);
    }
    this.screens.setPoints(this.points, this.bestScore);
    this.matchPoints += score.total;
    this.deathInfo = info;
    this.deathScore = { score, points: this.points, newBest, match: this.matchPoints };
    this.deathTimer = 1.1;
    this.spectateId = killerId;
    this.localId = -1;
    this.input.reset();
    this.setState('dead');
    // A natural break: the iOS app looks for a new web bundle (at most every 5 minutes).
    this.updates?.checkAtBreak();
  }

  // ------------------------------------------------------------------ loop

  private tick(dt: number): void {
    if (this.orientationPaused) return;
    if (this.online) {
      // The server runs the arena: only the input goes out.
      const local = this.world.getPlayer(this.localId);
      if (local && this.state === 'playing') {
        if (this.menuOpen) clearCommand(this.localCommand);
        else this.writeLocalCommand(local);
        this.online.sendInput(this.localCommand, dt);
      }
      return;
    }
    if (this.menuOpen) return;
    if (this.tutorial) this.localId = this.tutorial.localId;
    const local = this.world.getPlayer(this.localId);
    if (local && (this.state === 'playing' || this.state === 'tutorial')) {
      this.writeLocalCommand(local);
      this.transport.sendCommand(local.id, this.localCommand);
    }
    if (this.tutorial) this.tutorial.update(dt);
    else this.bots.update(dt);
    this.tickSimMs = 0;
    this.transport.step();
    this.finishDeath();
    this.checkMatch();
    this.simMs += (this.tickSimMs - this.simMs) * 0.1;
  }

  private writeLocalCommand(local: Player): void {
    const cam = this.renderer.camera;
    const screen = {
      x: cam.worldToScreenX(local.x),
      y: cam.worldToScreenY(local.y),
      radius: local.radius * cam.zoom,
    };
    this.input.writeCommand(this.localCommand, screen, Math.min(cam.viewWidth, cam.viewHeight));
  }

  private frame(alpha: number, frameDt: number): void {
    const online = this.online;
    if (online) {
      // The copy of the server arena is already interpolated: alpha 1.
      online.update(frameDt);
      alpha = 1;
      const id = online.remote.localId;
      if (this.state === 'playing' && id >= 0 && id !== this.localId) {
        this.localId = id;
        this.snapCamera = true;
      }
      const aspect = this.viewAspect();
      if (Math.abs(aspect - this.lastAspect) > 0.05) {
        this.lastAspect = aspect;
        online.sendView(aspect);
      }
    }
    const world = this.world;
    const events = world.drainEvents();
    const tutorial = this.tutorial;
    if (tutorial) {
      tutorial.handleEvents(events);
      for (const text of tutorial.notices) this.hud.toast(text, 1.8, 'bad');
      tutorial.notices.length = 0;
      if (this.localId !== tutorial.localId) {
        this.localId = tutorial.localId;
        this.snapCamera = true;
      }
      // A new scene: the fireballs, trails and effects of the scene before go too.
      if (this.tutorialScene !== tutorial.scenes) {
        this.tutorialScene = tutorial.scenes;
        this.renderer.clearWorldState();
      }
    }
    this.handleUiEvents(events);
    this.renderer.handleEvents(events, world);

    const effAlpha = this.simPaused ? 1 : alpha;
    const local = world.getPlayer(this.localId) ?? null;
    this.playFeedback(events, local, frameDt);
    // A caught slime in the tutorial comes back at the next tick: meanwhile the camera stays.
    if (local || !tutorial) this.updateView(local, effAlpha);

    const t0 = performance.now();
    this.renderer.render(world, effAlpha, frameDt, this.localId, this.view);
    this.renderMs += (performance.now() - t0 - this.renderMs) * 0.1;
    this.view.snap = false;

    this.hud.update(world, local, frameDt);
    if (local) this.updateControls(local);
    if (tutorial) this.tutorialOverlay.update(tutorial, this.renderer.camera);

    if (this.state === 'dead' && this.deathInfo && this.deathTimer > 0) {
      this.deathTimer -= frameDt;
      if (this.deathTimer <= 0 && this.deathScore) this.screens.showDeath(this.deathInfo, this.deathScore);
    }

    if (frameDt > 0) this.fps += (1 / frameDt - this.fps) * 0.05;
    if (this.debug) {
      const stats = this.renderer.stats;
      this.hud.setDebug(
        `${this.fps.toFixed(0)} fps | render ${this.renderMs.toFixed(1)} ms | ` +
          (this.online ? `online, ${this.online.remote.bufferMs.toFixed(0)} ms behind | ` : `sim ${this.simMs.toFixed(2)} ms/tick | `) +
          `entities ${world.entities.length} | players ${world.players.length} | drawn ${stats.neutralsDrawn}+${stats.playersDrawn}`,
      );
    } else {
      this.hud.setDebug(null);
    }
  }

  /** Sounds and vibration for the events of the frame. The arena behind the start screen is silent. */
  private playFeedback(events: readonly GameEvent[], local: Player | null, dt: number): void {
    // The roar of the local flame; it fades out in the menus.
    const live = local !== null && this.state === 'playing' && !this.menuOpen;
    this.sound.setFire(live && local.blazing ? 1 : 0, live && local.burning ? 1 : 0, dt);
    this.sound.updateMusic(this.musicMood);
    if (this.state === 'menu') {
      this.wasBoosting = false;
      return;
    }
    const view = this.feedbackView;
    view.id = local ? local.id : -1;
    view.mass = local ? local.mass : 0;
    this.sound.play(this.feedback.plan(events, view, performance.now() / 1000));
    const boosting = local !== null && local.boosting;
    if (boosting && !this.wasBoosting) this.sound.play(this.feedback.boost());
    this.wasBoosting = boosting;
  }

  private updateView(local: Player | null, alpha: number): void {
    const cam = this.renderer.camera;
    let target: Player | null = local;
    let zoomOut = 1;
    if (!target) {
      // Spectate: the killer after a death, otherwise the heaviest player.
      zoomOut = 1.25;
      target = this.world.getPlayer(this.spectateId) ?? (this.online ? this.world.getPlayer(this.online.remote.focusId) : undefined) ?? null;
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
    controls.setCooldown('repulse', local.repulseCooldown / cfg.repulsion.cooldown, local.repulseCooldown <= 0);
    controls.setBoostState(local.boosting, local.mass > cfg.mass.min + cfg.boost.minMassToStart);
  }

  private handleUiEvents(events: readonly GameEvent[]): void {
    const id = this.localId;
    if (id < 0) return;
    // A blast shows last, so its toast wins over the crash and burn toasts it causes.
    let boom: [string, ToastTone] | null = null;
    for (const e of events) {
      switch (e.type) {
        case 'fireball': {
          if (!e.formed || e.trapped.length === 0) break;
          if (e.playerId === id) {
            const points = Math.round(this.cfg.score.perTrap * e.trapped.length);
            this.hud.toast(t('toast.trapped', { names: this.names(e.trapped), points }), 2.4, 'good');
          } else if (e.trapped.includes(id)) {
            this.hud.toast(t('toast.trappedYou', { name: this.nameOf(e.playerId) }), 2.4, 'bad');
          }
          break;
        }
        case 'fireballBlast': {
          const victims = e.victims ?? [];
          if (victims.length === 0) break;
          const killed = victims.filter((v) => v.killed).map((v) => v.name);
          const hurt = victims.filter((v) => !v.killed).map((v) => v.name);
          if (e.playerId === id) {
            const points = this.blastPoints(victims);
            const text =
              killed.length > 0 && hurt.length > 0
                ? t('toast.boomBoth', { killed: listNames(killed), hurt: listNames(hurt), points })
                : killed.length > 0
                  ? t('toast.boomKill', { names: listNames(killed), points })
                  : t('toast.boomHit', { names: listNames(hurt), points });
            boom = [text, 'good'];
          } else if (victims.some((v) => v.id === id)) {
            boom = [t('toast.boomedYou', { name: this.nameOf(e.playerId) }), 'bad'];
          } else if (killed.length > 0 && !boom) {
            boom = [t('toast.boomed', { name: this.nameOf(e.playerId), names: listNames(killed) }), 'info'];
          }
          break;
        }
        case 'compress':
          if (e.playerId === id) this.hud.toast(t('toast.compressed', { level: e.level }), 2.2, 'level');
          break;
        case 'playerKilled':
          if (e.killerId === id) this.hud.toast(t(e.cause === 'crashed' ? 'toast.crashed' : 'toast.absorbed', { name: e.victimName }), 1.6, 'good');
          break;
        case 'shatter':
          if (e.playerId === id) {
            this.hud.toast(t('toast.shattered', { percent: Math.round(e.fraction * 100), seconds: this.cfg.shatter.regroupTime }), 2.2, 'bad');
          }
          break;
        case 'stone':
          if (e.playerId === id && e.on) this.hud.toast(t('toast.stone'), 2.2, 'level');
          break;
        case 'smash':
          if (e.playerId === id && e.targetKind === Kind.Player) {
            this.hud.toast(t('toast.smashed', { name: this.nameOf(e.targetId, true), mass: formatMass(e.brokenMass) }), 1.6, 'good');
          }
          break;
        case 'fire':
          // The rule shows the first few times only; the flame itself says the rest.
          if (e.playerId === id && e.on && this.fireHints < 3) {
            this.fireHints++;
            this.hud.toast(t('toast.onFire'), 2.4, 'level');
          }
          break;
        case 'flameRing':
          if (e.playerId === id) this.hud.toast(t('toast.ring'), 1.4, 'good');
          break;
        case 'bite':
          if (e.targetId === id) {
            this.hud.toast(t('toast.bitYou', { name: this.nameOf(e.playerId), mass: formatMass(e.mass) }), 1.8, 'bad');
          } else if (e.playerId === id) {
            this.hud.toast(t('toast.youBit', { name: this.nameOf(e.targetId, true), mass: formatMass(e.mass) }), 1.4, 'good');
          }
          break;
        case 'burn':
          if (e.playerId === id) {
            this.hud.toast(t('toast.youBurned', { name: this.nameOf(e.targetId, true) }), 1.6, 'good');
          } else if (e.targetId === id) {
            this.hud.toast(t('toast.burnedYou', { name: this.nameOf(e.playerId) }), 1.8, 'bad');
          }
          break;
        case 'regroup':
          if (e.playerId === id) {
            this.hud.toast(e.lost >= 1 ? t('toast.regrouped', { mass: formatMass(e.lost) }) : t('toast.regroupedAll'), 1.6, e.lost >= 1 ? 'info' : 'good');
          }
          break;
        default:
          break;
      }
    }
    if (boom) this.hud.toast(boom[0], 2.6, boom[1]);
  }

  /** The points a blast gives its owner: the fireball kills and hits, their kills and crashes, and the damage. */
  private blastPoints(victims: readonly { killed: boolean; mass: number }[]): number {
    const s = this.cfg.score;
    let points = 0;
    for (const v of victims) {
      points += v.killed ? s.perRingKill + s.perKill : s.perRingHit + (v.mass > 0 ? s.perCrash : 0);
      points += v.mass * s.perRingDamage;
    }
    return Math.round(points);
  }

  /** The name of a player; `lower`: "a player" in the middle of a sentence when it is gone. */
  private nameOf(playerId: number, lower = false): string {
    return this.world.getPlayer(playerId)?.name ?? t(lower ? 'aPlayerLower' : 'aPlayer');
  }

  private names(ids: readonly number[]): string {
    return listNames(ids.map((i) => this.nameOf(i, true)));
  }
}
