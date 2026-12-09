import { Application, Container, Graphics, Sprite, Text, type Texture } from 'pixi.js';
// Shader and particle code without eval(), so the game also runs under a
// strict Content Security Policy (for example inside an embedding frame).
import 'pixi.js/unsafe-eval';
import type { GameEvent } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import { FRAGMENT_TYPE, type Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { canAbsorb, heavyEnoughFor } from '../physics/CollisionSystem';
import { playerRadius, shieldRadius } from '../physics/MassModel';
import { BackgroundRenderer, type WarpSource } from './BackgroundRenderer';
import { Camera } from './Camera';
import { levelColor, textOn } from './Colors';
import { Effects } from './Effects';
import { drawBlaze, drawBlazeOver, drawBurn, FLAME_CORE, FLAME_MID, FLAME_OUTER } from './Fire';
import { Fireballs } from './Fireballs';
import { FlameTrails } from './FlameTrails';
import { GravityFieldRenderer, type FieldRing } from './GravityFieldRenderer';
import type { JellyBody, JellyContact, JellyInput } from './JellyRenderer';
import { NeutralRenderer } from './NeutralRenderer';
import { drawDroplet, drawPieceEyes, drawSlime, drawSlimeGhost, HURT_TIME, SlimeVisual, STONE_COLOR, type GooLink } from './SlimeRenderer';
import { drawStoneItem, STONE_GLOW } from './StoneItems';
import { createSheenTexture, createSoftDiscTexture } from './Textures';

interface PlayerGhost {
  jelly: JellyBody;
  x: number;
  y: number;
  radius: number;
  color: number;
  absorberId: number;
  age: number;
  duration: number;
}

/** A goo droplet that comes off a tail (visual only). */
interface Drip {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  age: number;
  life: number;
  ownerId: number;
  color: number;
}

/** Where the camera should look. */
export interface ViewTarget {
  x: number;
  y: number;
  halfHeight: number;
  snap?: boolean;
}

const REPULSE_COLOR = 0x5ef2ff;
const SHATTER_COLOR = 0xff4d6d;
/** The puff when a flame goes out. */
const SMOKE_COLOR = 0x9a8fb5;
/** Depth of the bite mark, in body radii. */
const BITE_DEPTH = 0.5;
const BADGE_RING = 0x1c1440;
/** Half size (pixels) of the soft disc texture under the bodies. */
const DISC_HALF = 64;
/** Direction of the level badge on the body (top right). */
const BADGE_ANGLE = -0.8;
/** Liquid necks per body (droplets first, then the closest food). */
const MAX_LINKS = 8;
const MAX_DRIPS = 160;
const DRIP_LIFE = 0.9;

/**
 * Draws the world with PixiJS. It reads the simulation state and never
 * changes it. Positions are interpolated between the last two ticks, so the
 * 30 Hz simulation renders smoothly at the display rate.
 */
export class Renderer {
  readonly app = new Application();
  readonly camera: Camera;
  private readonly cfg: GameConfig;
  private parent: HTMLElement | null = null;
  private width = 0;
  private height = 0;

  private readonly worldLayer = new Container();
  private readonly labelLayer = new Container();
  private readonly background: BackgroundRenderer;
  private readonly field = new GravityFieldRenderer();
  private readonly neutrals = new NeutralRenderer();
  /** Slime strands from shatter pieces to their owner while they return. */
  private readonly tethers = new Graphics();
  /** Shadows and level glows under the bodies (sprites). */
  private readonly under = new Container();
  private readonly underPool: Sprite[] = [];
  private underUsed = 0;
  private readonly discTexture: Texture;
  /** Wet surface of the bodies. */
  private readonly sheen: Texture;
  /** Eyes of the shatter pieces. */
  private readonly pieceFaces = new Graphics();
  /** Stone items. */
  private readonly items = new Graphics();
  /** Last seen appearance count of each stone item slot (effect for a new item). */
  private itemSerials: number[] = [];
  private readonly bodies = new Graphics();
  private readonly effects = new Effects();
  /** Fire mode: flame trails and the flash of a closed flame ring (under the bodies). */
  private readonly trails: FlameTrails;
  /** Fire mode: the fireballs of flame rings, their countdowns and blasts. */
  private readonly fireballs: Fireballs;
  /** Level badges (screen space). */
  private readonly badges = new Graphics();

  private readonly visuals = new Map<number, SlimeVisual>();
  private ghosts: PlayerGhost[] = [];
  private readonly rings: FieldRing[] = [];
  private readonly warpSources: WarpSource[] = [];
  private readonly contacts: JellyContact[] = [];
  private readonly links: GooLink[] = [];
  private readonly linkGaps: number[] = [];
  private drips: Drip[] = [];
  private readonly labels: Text[] = [];
  private readonly badgeTexts: Text[] = [];
  private readonly sorted: Player[] = [];
  private readonly neighbors: number[] = [];
  private time = 0;
  private localId = -1;
  /** Screen shake amplitude (pixels). */
  private shake = 0;
  private threatX = 0;
  private threatY = 0;

  constructor(cfg: GameConfig) {
    this.cfg = cfg;
    this.camera = new Camera(cfg);
    this.background = new BackgroundRenderer(cfg);
    this.discTexture = createSoftDiscTexture(DISC_HALF * 2);
    this.sheen = createSheenTexture();
    const ring = cfg.fire.ring;
    this.trails = new FlameTrails(ring.trailTime, ring.cooldown, 16);
    this.fireballs = new Fireballs(ring.fuse);
  }

  async init(parent: HTMLElement, resolution: number): Promise<void> {
    this.parent = parent;
    await this.app.init({
      background: this.cfg.render.background,
      antialias: true,
      resolution,
      autoDensity: true,
      autoStart: false,
      width: Math.max(1, parent.clientWidth),
      height: Math.max(1, parent.clientHeight),
      powerPreference: 'high-performance',
    });
    this.app.ticker.stop();
    parent.appendChild(this.app.canvas);
    this.worldLayer.addChild(
      this.background.dots,
      this.background.frame,
      this.field.graphics,
      this.trails.graphics,
      this.fireballs.graphics,
      this.tethers,
      this.under,
      this.neutrals.container,
      this.pieceFaces,
      this.items,
      this.bodies,
      this.effects.graphics,
    );
    this.labelLayer.addChild(this.fireballs.labels, this.badges);
    this.app.stage.addChild(this.background.backdrop, this.worldLayer, this.labelLayer);
    this.checkResize();
  }

  get canvas(): HTMLCanvasElement {
    return this.app.canvas;
  }

  get stats(): { neutralsDrawn: number; playersDrawn: number } {
    return { neutralsDrawn: this.neutrals.visibleCount, playersDrawn: this.sorted.length };
  }

  private checkResize(): void {
    if (!this.parent) return;
    const w = Math.max(1, this.parent.clientWidth);
    const h = Math.max(1, this.parent.clientHeight);
    if (w !== this.width || h !== this.height) {
      this.width = w;
      this.height = h;
      this.app.renderer.resize(w, h);
      this.camera.resize(w, h);
      this.background.resize(w, h);
    }
  }

  /** Effects, faces and jelly reactions for the events of the last ticks. */
  handleEvents(events: readonly GameEvent[], world: World): void {
    const cam = this.camera;
    for (const e of events) {
      switch (e.type) {
        case 'absorb': {
          const absorber = world.getPlayer(e.absorberId);
          const av = absorber ? this.visuals.get(absorber.id) : undefined;
          if (e.preyKind === Kind.Player) {
            const v = this.visuals.get(e.preyId);
            if (v) {
              this.ghosts.push({
                jelly: v.jelly,
                x: e.x,
                y: e.y,
                radius: e.preyRadius,
                color: v.color,
                absorberId: e.absorberId,
                age: 0,
                duration: 0.38,
              });
              this.visuals.delete(e.preyId);
            }
            if (absorber) {
              if (av) {
                const dx = e.x - absorber.x;
                const dy = e.y - absorber.y;
                const d = Math.sqrt(dx * dx + dy * dy) || 1;
                av.jelly.kick(dx / d, dy / d, 2.2, 2);
                av.jelly.pulse(0.6);
                av.eat = 0.8;
                // A whole player: chew it, then burp.
                av.startChew();
              }
              this.effects.ring(absorber.x, absorber.y, absorber.radius, absorber.radius * 2.2, 0.45, absorber.color, 3, 0.7);
              this.effects.burst(e.x, e.y, 14, 260, 5, e.preyColor, 0.5);
              if (absorber.id === this.localId) this.addShake(5);
            }
          } else if (cam.circleVisible(e.x, e.y, e.preyRadius, 60)) {
            this.neutrals.addGhost(e.x, e.y, e.preyRadius, e.preyColor, e.absorberId);
            if (absorber && av) {
              const dx = e.x - absorber.x;
              const dy = e.y - absorber.y;
              const d = Math.sqrt(dx * dx + dy * dy) || 1;
              av.jelly.kick(dx / d, dy / d, Math.min(1.2, (e.mass / absorber.mass) * 12), 3);
              if (e.mass >= absorber.mass * 0.02) av.eat = Math.max(av.eat, 0.35);
            }
          }
          break;
        }
        case 'compress': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          if (v) {
            v.jelly.radiusImpulse(-v.jelly.radius * 7);
            v.jelly.flash = 1;
          }
          const color = levelColor(e.level, this.time);
          this.effects.ring(e.x, e.y, e.radius, e.radius * 7, 0.8, color, 5, 0.95);
          this.effects.ring(e.x, e.y, e.radius * 0.5, e.radius * 4, 0.55, 0xffffff, 6, 0.9, true);
          this.effects.burst(e.x, e.y, 22, e.radius * 6, 4, color, 0.7);
          if (p && p.id === this.localId) this.addShake(9);
          break;
        }
        case 'shatter': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          if (v) {
            v.jelly.kick(e.nx, e.ny, 2.5 + 5 * e.fraction, 2);
            v.jelly.pulse(1.2 + 2 * e.fraction);
            v.jelly.flash = Math.max(v.jelly.flash, 0.5);
            v.eat = 0;
          }
          const r = p ? p.radius : 20;
          const color = p ? p.color : SHATTER_COLOR;
          this.effects.ring(e.x, e.y, r, r * (2.5 + 4 * e.fraction), 0.5, SHATTER_COLOR, 4, 0.85);
          this.effects.burst(e.x, e.y, 10 + Math.round(22 * e.fraction), 220 + e.impactSpeed * 0.4, 5, color, 0.6);
          if (e.playerId === this.localId) this.addShake(5 + 14 * e.fraction);
          break;
        }
        case 'regroup': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          if (v) {
            v.jelly.pulse(0.8);
            v.eat = Math.max(v.eat, 0.5);
          }
          if (p) this.effects.ring(p.x, p.y, p.radius * 1.8, p.radius, 0.35, p.color, 3, 0.8);
          break;
        }
        case 'repulse': {
          const p = world.getPlayer(e.playerId);
          this.effects.ring(e.x, e.y, p ? p.radius : 10, e.radius, 0.45, REPULSE_COLOR, 4, 0.9, true);
          const v = this.visuals.get(e.playerId);
          if (v) v.jelly.pulse(1.6);
          if (e.playerId === this.localId) this.addShake(3);
          break;
        }
        case 'stone': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          const r = p ? p.radius : 20;
          if (e.on) {
            this.effects.ring(e.x, e.y, 8, r * 3.2, 0.5, STONE_GLOW, 4, 0.9);
            this.effects.burst(e.x, e.y, 16, 320, 4, STONE_GLOW, 0.5);
            if (v) {
              v.jelly.pulse(1.4);
              v.jelly.flash = 0.8;
            }
            if (e.playerId === this.localId) this.addShake(4);
          } else if (p) {
            // The stone crumbles off.
            this.effects.burst(p.x, p.y, 18, 180 + r * 3, 4, STONE_COLOR, 0.55);
            if (v) v.jelly.pulse(1.2);
          }
          break;
        }
        case 'smash': {
          const p = world.getPlayer(e.playerId);
          const r = p ? p.radius : 20;
          const cx = (p ? p.x : e.x) + e.nx * r;
          const cy = (p ? p.y : e.y) + e.ny * r;
          const k = Math.min(1, e.brokenMass / Math.max(50, p ? p.mass : 100));
          this.effects.burst(cx, cy, 12 + Math.round(18 * k), 240 + e.speed * 0.3, 5, STONE_COLOR, 0.5);
          this.effects.ring(cx, cy, 4, r * (1.2 + 1.8 * k), 0.35, 0xffffff, 3, 0.8);
          const v = this.visuals.get(e.playerId);
          if (v) v.jelly.kick(e.nx, e.ny, -1.6, 2);
          if (e.playerId === this.localId || e.targetId === this.localId) this.addShake(4 + 8 * k);
          break;
        }
        case 'fire': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          const r = p ? p.radius : 20;
          if (e.on) {
            this.effects.ring(e.x, e.y, r, r * 2.6, 0.4, FLAME_MID, 4, 0.9);
            this.effects.burst(e.x, e.y, 16, 260 + r * 3, 4, FLAME_CORE, 0.45);
            if (v) v.jelly.pulse(1.2);
            if (e.playerId === this.localId) this.addShake(3);
          } else if (p) {
            // The flame goes out in a puff of smoke.
            this.effects.burst(p.x, p.y, 10, 120 + r * 2, 4, SMOKE_COLOR, 0.5);
          }
          break;
        }
        case 'burn': {
          const target = world.getPlayer(e.targetId);
          const r = target ? target.radius : 30;
          this.effects.ring(e.x, e.y, 6, r * 1.6, 0.45, FLAME_OUTER, 5, 0.95);
          this.effects.ring(e.x, e.y, 4, r * 0.9, 0.3, 0xffffff, 3, 0.8);
          this.effects.burst(e.x, e.y, 26, 300 + r * 2, 5, FLAME_MID, 0.6);
          this.effects.burst(e.x, e.y, 12, 200, 4, FLAME_CORE, 0.45);
          const v = target ? this.visuals.get(target.id) : undefined;
          if (v && target) {
            const dx = target.x - e.x;
            const dy = target.y - e.y;
            const d = Math.sqrt(dx * dx + dy * dy) || 1;
            v.jelly.kick(dx / d, dy / d, 2, 2);
            v.jelly.flash = Math.max(v.jelly.flash, 0.6);
          }
          if (e.playerId === this.localId || e.targetId === this.localId) this.addShake(7);
          break;
        }
        case 'bite': {
          // A piece of the prey flies into the biter; the prey wobbles away.
          const biter = world.getPlayer(e.playerId);
          const target = world.getPlayer(e.targetId);
          const pieceR = playerRadius(e.mass, 0, world.config) * 0.8;
          if (biter) this.neutrals.addGhost(e.x + e.nx * pieceR, e.y + e.ny * pieceR, pieceR, e.color, biter.id);
          const bv = this.visuals.get(e.playerId);
          if (bv) {
            bv.jelly.kick(e.nx, e.ny, 1.8, 2);
            bv.jelly.pulse(0.7);
            bv.startChew();
          }
          const tv = target ? this.visuals.get(target.id) : undefined;
          if (tv) {
            // A round piece with tooth marks is missing on the side of the biter; it heals by itself.
            tv.jelly.bite(-e.nx, -e.ny, BITE_DEPTH);
            tv.jelly.kick(e.nx, e.ny, 1.5, 2);
            tv.jelly.flash = Math.max(tv.jelly.flash, 0.5);
            tv.hurt = HURT_TIME;
          }
          this.effects.burst(e.x, e.y, 18, 260, 5, e.color, 0.5);
          this.effects.ring(e.x, e.y, 6, pieceR * 2.2, 0.35, 0xffffff, 3, 0.8);
          if (e.targetId === this.localId) this.addShake(9);
          else if (e.playerId === this.localId) this.addShake(4);
          break;
        }
        case 'crash': {
          // A fireball hit: pieces in the color of the hit player fly away
          // from the fireball; tiny pieces burn away in sparks.
          const target = world.getPlayer(e.targetId);
          const r = target ? target.radius : playerRadius(e.mass, 0, world.config);
          const base = Math.atan2(e.ny, e.nx);
          const spread = e.killed ? Math.PI : 1.3;
          const count = e.killed ? 34 : 12 + Math.min(16, Math.round(e.mass / 25));
          for (let i = 0; i < count; i++) {
            const a = base + (Math.random() * 2 - 1) * spread;
            const speed = (260 + r * 4) * (0.5 + Math.random() * 0.7);
            const color = e.dust > 0 && i % 2 === 0 ? FLAME_MID : e.color;
            this.effects.spark(e.x, e.y, Math.cos(a) * speed, Math.sin(a) * speed, 3 + Math.random() * 4, color, 0.45 + Math.random() * 0.4);
          }
          if (e.dust > 0) this.effects.burst(e.x, e.y, 14, 140 + r * 2, 4, SMOKE_COLOR, 0.8);
          if (e.killed) {
            this.effects.ring(e.x, e.y, r * 0.6, r * 2.6, 0.45, e.color, 6, 0.95);
            this.effects.ring(e.x, e.y, r * 0.3, r * 1.4, 0.3, 0xffffff, 3, 0.8);
          }
          if (e.playerId === this.localId || e.targetId === this.localId) this.addShake(e.killed ? 10 : 5);
          break;
        }
        case 'flameRing': {
          this.trails.ring(e.playerId, e.x, e.y, e.radius, e.points, this.time, this.effects);
          if (e.playerId === this.localId) this.addShake(5);
          else if (cam.circleVisible(e.x, e.y, e.radius)) this.addShake(3);
          break;
        }
        case 'fireball': {
          const fresh = !this.fireballs.trapping(this.localId);
          this.fireballs.count(e, world.time, this.time);
          // The local player is caught: a hard jolt when the fireball forms, a small one at each number.
          if (this.localId >= 0 && e.trapped.includes(this.localId)) this.addShake(fresh ? 10 : 3);
          break;
        }
        case 'fireballBlast': {
          this.fireballs.blast(e, this.effects);
          const local = world.getPlayer(this.localId);
          const near = local !== undefined && (local.x - e.x) ** 2 + (local.y - e.y) ** 2 < e.reach * e.reach;
          if (near && e.playerId !== this.localId) this.addShake(18);
          else if (e.playerId === this.localId) this.addShake(10);
          else if (cam.circleVisible(e.x, e.y, e.reach)) this.addShake(6);
          break;
        }
        case 'spawn': {
          const p = world.getPlayer(e.playerId);
          if (p) {
            this.effects.ring(p.x, p.y, p.radius * 3, p.radius, 0.5, p.color, 3, 0.7);
            this.effects.burst(p.x, p.y, 10, 160, 3, p.color, 0.45);
          }
          break;
        }
        default:
          break;
      }
    }
  }

  /**
   * Forgets everything that belongs to the shown world (bodies, droplets,
   * effects). Call it when another world is shown: player ids start again.
   */
  clearWorldState(): void {
    this.visuals.clear();
    this.itemSerials = [];
    this.ghosts = [];
    this.drips.length = 0;
    this.neutrals.clearGhosts();
    this.effects.clear();
    this.trails.clear();
    this.fireballs.clear();
    this.shake = 0;
  }

  private addShake(pixels: number): void {
    this.shake = Math.min(18, Math.max(this.shake, pixels));
  }

  render(world: World, alpha: number, dt: number, localId: number, view: ViewTarget): void {
    this.checkResize();
    this.time += dt;
    this.localId = localId;
    const cfg = this.cfg;
    const cam = this.camera;
    cam.update(dt, view.x, view.y, view.halfHeight, view.snap);
    let shakeX = 0;
    let shakeY = 0;
    if (this.shake > 0.2) {
      shakeX = (Math.random() * 2 - 1) * this.shake;
      shakeY = (Math.random() * 2 - 1) * this.shake;
      this.shake *= Math.exp(-dt * 10);
    } else {
      this.shake = 0;
    }
    this.worldLayer.scale.set(cam.zoom);
    this.worldLayer.position.set(cam.viewWidth / 2 - cam.x * cam.zoom + shakeX, cam.viewHeight / 2 - cam.y * cam.zoom + shakeY);

    const local = world.getPlayer(localId) ?? null;
    const ratio = cfg.absorption.ratio;

    // Visible players, light to heavy (heavier bodies on top).
    const sorted = this.sorted;
    sorted.length = 0;
    let ringCount = 0;
    const otherRings = world.config.render.otherRings;
    let leader: Player | null = null;
    const trailsOn = cfg.fire.enabled && cfg.fire.ring.enabled;
    this.warpSources.length = 0;
    for (const p of world.players) {
      if (!leader || p.mass > leader.mass) leader = p;
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const y = p.prevY + (p.y - p.prevY) * alpha;
      const range = p.gravityRange;
      if (range > 0 && cam.circleVisible(x, y, range)) {
        if (otherRings || p.id === localId) this.addRing(p, x, y, range, local, ratio, ringCount++);
        if (this.warpSources.length < 24) {
          this.warpSources.push({
            x,
            y,
            range,
            radius: p.radius,
            strength: cfg.render.fieldWarpStrength * 0.45 * p.radius * Math.sqrt(p.gravityMultiplier),
          });
        }
      }
      if (cam.circleVisible(x, y, p.radius * 2, 20)) sorted.push(p);
      if (p.blazing && trailsOn) this.trails.record(p.id, x, y, p.radius, this.time);
    }
    sorted.sort((a, b) => a.mass - b.mass);

    this.background.draw(cam, this.warpSources);
    this.field.draw(cam, this.rings, ringCount);
    this.trails.update(this.time, dt, this.effects);
    this.trails.draw(cam, this.time);
    this.fireballs.update(world.time, dt, this.effects, cam);
    this.fireballs.draw(cam, world.time, this.time);
    this.drawTethers(world, alpha);
    this.neutrals.draw(world, cam, alpha, dt, (id) => {
      const p = world.getPlayer(id);
      return p ? { x: p.prevX + (p.x - p.prevX) * alpha, y: p.prevY + (p.y - p.prevY) * alpha } : null;
    });
    this.drawPieceFaces(world, alpha);
    this.drawItems(world);

    // Player bodies.
    this.bodies.clear();
    this.underUsed = 0;
    this.updateDrips(dt);
    this.drawGhosts(world, alpha, dt);
    for (const p of sorted) this.drawPlayer(world, p, alpha, dt, ratio, p === leader);
    for (let i = this.underUsed; i < this.underPool.length; i++) this.underPool[i].visible = false;

    // Forget visuals of players that are gone.
    if (this.visuals.size > world.players.length + 8) {
      for (const id of this.visuals.keys()) if (!world.getPlayer(id)) this.visuals.delete(id);
    }

    this.effects.update(dt);
    this.effects.draw(cam);
    this.drawOverlays(sorted, alpha, localId);
    // A trapped player is safe when its push shield still holds at the blast: the note says when to push.
    const pushHint = local !== null && cfg.repulsion.shield && local.repulseCooldown <= 0 && this.fireballs.blastWithin(local.id, world.time, cfg.repulsion.protectionTime - 0.2);
    this.fireballs.drawLabels(cam, this.time, local, pushHint);
    this.app.render();
  }

  private addRing(p: Player, x: number, y: number, range: number, local: Player | null, ratio: number, index: number): void {
    const cfg = this.cfg;
    let ring = this.rings[index];
    if (!ring) {
      ring = { x: 0, y: 0, range: 0, color: 0, alpha: 0, width: 1 };
      this.rings[index] = ring;
    }
    ring.x = x;
    ring.y = y;
    ring.range = range;
    ring.color = cfg.render.ringColor;
    ring.width = 1.4;
    let a = 0.1;
    if (local && p.id === local.id) {
      a = 0.2;
    } else if (local) {
      const dx = p.x - local.x;
      const dy = p.y - local.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      // 1 when the local player is inside the range, fading with distance.
      const relevance = Math.max(0.2, Math.min(1, 1 - (d - range) / (range * 1.2)));
      // A stone or a blazing player cannot be absorbed: nothing is a threat to it.
      if (p.mass >= local.mass * ratio && local.stoneTimer <= 0 && !local.blazing) {
        ring.color = cfg.render.threatColor;
        ring.width = 2;
        a = 0.1 + 0.3 * relevance;
      } else {
        a = 0.1 * relevance;
      }
    }
    // Rings that are small on screen add only clutter.
    const screenRange = range * this.camera.zoom;
    if (screenRange < 50) a *= screenRange / 50;
    ring.alpha = a;
  }

  /**
   * 0..1: how close the nearest player that can absorb `p` is. Sets
   * threatX/threatY to the unit direction to it.
   */
  private fearOf(world: World, p: Player, ratio: number): number {
    let best = 0;
    this.threatX = 0;
    this.threatY = 0;
    for (const o of world.players) {
      if (o === p || !canAbsorb(o, p, ratio)) continue;
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const reach = Math.max(o.gravityRange, (o.radius + p.radius) * 2.5);
      const f = 1 - (d - o.radius - p.radius) / reach;
      if (f > best) {
        best = f;
        this.threatX = dx / d;
        this.threatY = dy / d;
      }
    }
    return Math.min(1, best * 1.4);
  }

  private underSprite(): Sprite {
    let s = this.underPool[this.underUsed];
    if (!s) {
      s = new Sprite(this.discTexture);
      s.anchor.set(0.5);
      this.under.addChild(s);
      this.underPool.push(s);
    }
    s.visible = true;
    this.underUsed++;
    return s;
  }

  private drawPlayer(world: World, p: Player, alpha: number, dt: number, ratio: number, leader: boolean): void {
    const cfg = this.cfg;
    const cam = this.camera;
    const x = p.prevX + (p.x - p.prevX) * alpha;
    const y = p.prevY + (p.y - p.prevY) * alpha;
    let v = this.visuals.get(p.id);
    if (!v) {
      const points = Math.max(32, Math.min(64, cfg.render.jellyPoints));
      v = new SlimeVisual(points, p.radius, p.id, p.color);
      this.visuals.set(p.id, v);
    }
    v.color = p.color;
    // Stone mode, flickering in its last 1.5 s.
    let stoneTarget = 0;
    if (p.stoneTimer > 0) stoneTarget = p.stoneTimer < 1.5 && Math.sin(this.time * 16) > 0 ? 0.4 : 1;
    v.stone += (stoneTarget - v.stone) * (1 - Math.exp(-14 * dt));
    if (v.stone < 0.003) v.stone = 0;
    // The flame gets smaller while it burns down after the player slowed down.
    const blazeTarget = p.blazing ? 0.4 + 0.6 * p.heat : 0;
    v.blaze += (blazeTarget - v.blaze) * (1 - Math.exp(-10 * dt));
    if (v.blaze < 0.003) v.blaze = 0;
    v.burn += ((p.burnTimer > 0 ? Math.min(1, p.burnTimer * 2) : 0) - v.burn) * (1 - Math.exp(-8 * dt));
    if (v.burn < 0.003) v.burn = 0;

    // Contacts: other players and heavy neutral objects that touch this body
    // and cannot be absorbed (absorbable bodies overlap instead).
    let contactCount = 0;
    const reach = p.radius * 1.1;
    for (const o of this.sorted) {
      if (o === p) continue;
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const rs = reach + o.radius;
      if (dx * dx + dy * dy > rs * rs) continue;
      if (canAbsorb(p, o, ratio) || canAbsorb(o, p, ratio)) continue;
      contactCount = this.pushContact(contactCount, o.prevX + (o.x - o.prevX) * alpha, o.prevY + (o.y - o.prevY) * alpha, o.radius);
    }

    // Goo droplets of this body; they are drawn under it.
    const g = this.bodies;
    let linkCount = 0;
    for (const d of this.drips) {
      if (d.ownerId !== p.id) continue;
      const t = d.age / d.life;
      const r = d.radius * (1 - 0.65 * t * t);
      drawDroplet(g, d.x, d.y, r, d.color, t > 0.7 ? 1 - (t - 0.7) / 0.3 : 1);
      if (linkCount < MAX_LINKS) linkCount = this.pushLink(linkCount, d.x, d.y, r, 0.55, 2.2, -1);
    }
    const dropLinks = linkCount;

    const linkRange = p.radius * 1.4 + 30;
    const n = world.hash.query(p.x, p.y, Math.max(p.radius + 40, linkRange), this.neighbors);
    for (let k = 0; k < n; k++) {
      const e = world.entities[this.neighbors[k]];
      if (!e || e.kind !== Kind.Neutral) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d2 = dx * dx + dy * dy;
      const ex = e.prevX + (e.x - e.prevX) * alpha;
      const ey = e.prevY + (e.y - e.prevY) * alpha;
      if (!heavyEnoughFor(p, e, world.config)) {
        const rs = reach + e.radius;
        if (contactCount < 8 && d2 <= rs * rs) contactCount = this.pushContact(contactCount, ex, ey, e.radius);
        if ((e as Neutral).typeIndex !== FRAGMENT_TYPE || e.ownerId !== p.id) continue;
      }
      // Food it can absorb, its own droplets and its own returning pieces:
      // the goo reaches out to them.
      const gap = Math.sqrt(d2) - p.radius - e.radius;
      const linkReach = Math.min(6, Math.max(1.5, (p.radius * 0.3) / Math.max(1, e.radius)));
      if (gap > e.radius * linkReach || gap < -e.radius) continue;
      linkCount = this.pushLink(linkCount, ex, ey, e.radius, e.ownerId === p.id ? 0.5 : 0.42, linkReach, gap, dropLinks);
    }

    const referenceSpeed = p.maxSpeed || cfg.movement.baseSpeed;
    const input: JellyInput = {
      x,
      y,
      radius: p.radius,
      vx: p.vx,
      vy: p.vy,
      gx: p.gx,
      gy: p.gy,
      referenceSpeed,
      boosting: p.boosting,
      contacts: this.contacts,
      contactCount,
      stone: v.stone,
    };
    v.jelly.update(dt, input);
    const fear = this.fearOf(world, p, ratio);
    v.updateFace(dt, p.vx, p.vy, referenceSpeed, fear, this.threatX, this.threatY, p.regroupTimer > 0, this.time + v.phase);

    const R = v.jelly.radius;
    const zoom = cam.zoom;
    if (v.stone < 0.5) this.spawnDrip(p, v, x, y, dt, referenceSpeed, R * zoom);
    // Seen from above: a glow in the body color around it (no shadow), and the
    // glow of the compression level.
    const halo = this.underSprite();
    halo.position.set(x, y);
    halo.scale.set((R * 1.55) / DISC_HALF);
    halo.tint = p.color;
    halo.alpha = 0.38;
    const level = p.compressionLevel;
    if (level >= 1) {
      const glow = this.underSprite();
      glow.position.set(x, y);
      glow.scale.set((R * (1.45 + 0.06 * Math.min(level, 8))) / DISC_HALF);
      glow.tint = levelColor(level, this.time);
      glow.alpha = 0.5 + 0.12 * Math.sin(this.time * 3 + v.phase);
    }

    this.drawFire(p, v, x, y, R, dt);

    // A stone has no goo necks.
    drawSlime(g, v, x, y, zoom, this.time + v.phase, leader, this.links, v.stone > 0.5 ? 0 : linkCount, this.sheen);
    if (v.blaze > 0) {
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const fx = speed > 30 ? p.vx / speed : p.facingX;
      const fy = speed > 30 ? p.vy / speed : p.facingY;
      drawBlazeOver(g, x, y, R, fx, fy, this.time + v.phase, v.blaze);
    }

    if (p.spawnProtection > 0 || p.hitProtection > 0) {
      // A soap bubble around a new player, and around a bitten one while nobody can absorb it.
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 8);
      g.circle(x, y, R * 1.28)
        .fill({ color: 0xffffff, alpha: 0.08 + 0.05 * pulse })
        .stroke({ width: 2 / zoom, color: 0xffffff, alpha: 0.35 + 0.35 * pulse });
      g.ellipse(x - R * 0.55, y - R * 0.7, R * 0.22, R * 0.1).fill({ color: 0xffffff, alpha: 0.35 });
    }
    if (p.repulseProtection > 0 && cfg.repulsion.shield) {
      // The shield after a push: the ring nobody can pass, and an arc for the time left.
      const ring = R + shieldRadius(p.mass, p.radius, cfg) - p.radius;
      const fade = Math.min(1, p.repulseProtection * 2.5);
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 10);
      g.circle(x, y, ring)
        .fill({ color: REPULSE_COLOR, alpha: (0.07 + 0.03 * pulse) * fade })
        .stroke({ width: 2 / zoom, color: REPULSE_COLOR, alpha: 0.45 * fade });
      const left = Math.min(1, p.repulseProtection / cfg.repulsion.protectionTime);
      const start = -Math.PI / 2;
      g.moveTo(x + Math.cos(start) * ring, y + Math.sin(start) * ring)
        .arc(x, y, ring, start, start + left * Math.PI * 2)
        .stroke({ width: 4 / zoom, color: REPULSE_COLOR, alpha: 0.9 * fade, cap: 'round' });
    }
    if (p.regroupTimer > 0) {
      // Regroup countdown: the arc shrinks until the pieces are back.
      const left = Math.min(1, p.regroupTimer / cfg.shatter.regroupTime);
      const r = R * 1.35 + 3 / zoom;
      const start = -Math.PI / 2;
      g.moveTo(x + Math.cos(start) * r, y + Math.sin(start) * r)
        .arc(x, y, r, start, start + left * Math.PI * 2)
        .stroke({ width: 4 / zoom, color: SHATTER_COLOR, alpha: 0.85, cap: 'round' });
    }
  }

  /**
   * Fire mode on a body: the heat glow while it heats up, the flame comet
   * while it blazes (with sparks behind it), and the flames of a burning body.
   * Drawn before the body, so the body sits in the fire.
   */
  private drawFire(p: Player, v: SlimeVisual, x: number, y: number, R: number, dt: number): void {
    const heat = p.blazing ? 1 : p.heat;
    if (heat > 0.02 || v.blaze > 0) {
      const glow = this.underSprite();
      glow.position.set(x, y);
      // A blazing body glows far around it: a fireball is visible from across the screen.
      glow.scale.set((R * (1.5 + Math.max(heat * 0.5, v.blaze * 1.3))) / DISC_HALF);
      glow.tint = FLAME_MID;
      glow.alpha = 0.25 + Math.max(heat * 0.32, v.blaze * 0.6);
    }
    const g = this.bodies;
    const time = this.time + v.phase;
    if (v.burn > 0) drawBurn(g, x, y, R, time, v.phase * 7, v.burn);
    if (v.blaze > 0) {
      const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
      const dx = speed > 30 ? p.vx / speed : p.facingX;
      const dy = speed > 30 ? p.vy / speed : p.facingY;
      drawBlaze(g, x, y, R, dx, dy, time, v.blaze);
      // Sparks fly off behind it.
      if (this.camera.circleVisible(x, y, R * 3) && Math.random() < dt * 70) {
        const side = (Math.random() - 0.5) * R * 1.4;
        const back = 120 + Math.random() * 160;
        this.effects.spark(
          x - dx * R - dy * side,
          y - dy * R + dx * side,
          p.vx * 0.25 - dx * back + (Math.random() - 0.5) * 80,
          p.vy * 0.25 - dy * back + (Math.random() - 0.5) * 80,
          2 + Math.random() * 3,
          Math.random() < 0.5 ? FLAME_CORE : FLAME_MID,
          0.35 + Math.random() * 0.25,
        );
      }
    } else if (heat > 0.35 && Math.random() < dt * 25 * heat) {
      // Heating up: a few sparks come off the rim.
      const a = Math.random() * Math.PI * 2;
      this.effects.spark(x + Math.cos(a) * R, y + Math.sin(a) * R, Math.cos(a) * 90, Math.sin(a) * 90, 2 + 2 * heat, FLAME_MID, 0.3);
    }
    if (v.burn > 0.3 && this.camera.circleVisible(x, y, R * 2) && Math.random() < dt * 18) {
      const a = Math.random() * Math.PI * 2;
      this.effects.spark(x + Math.cos(a) * R * 1.1, y + Math.sin(a) * R * 1.1, Math.cos(a) * 140, Math.sin(a) * 140, 3, FLAME_OUTER, 0.45);
    }
  }

  /** The stone items in the view, and a ring where a new one appears. */
  private drawItems(world: World): void {
    const g = this.items;
    g.clear();
    const cam = this.camera;
    const r = this.cfg.stone.itemRadius;
    const items = world.stoneItems;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const seen = this.itemSerials[i];
      if (seen !== item.serial) {
        if (seen !== undefined && item.active && cam.circleVisible(item.x, item.y, r * 3)) {
          this.effects.ring(item.x, item.y, r * 0.4, r * 3, 0.6, STONE_GLOW, 3, 0.8);
        }
        this.itemSerials[i] = item.serial;
      }
      if (!item.active || !cam.circleVisible(item.x, item.y, r * 2.5)) continue;
      drawStoneItem(g, item.x, item.y, r, this.time, i);
    }
  }

  /** Slime strands that show which player the flying pieces belong to. */
  private drawTethers(world: World, alpha: number): void {
    const g = this.tethers;
    g.clear();
    if (world.ownedFragments === 0) return;
    const cam = this.camera;
    for (const e of world.fragments) {
      if (!e.alive || e.ownerId < 0) continue;
      const owner = world.getPlayer(e.ownerId);
      if (!owner) continue;
      const x = e.prevX + (e.x - e.prevX) * alpha;
      const y = e.prevY + (e.y - e.prevY) * alpha;
      const ox = owner.prevX + (owner.x - owner.prevX) * alpha;
      const oy = owner.prevY + (owner.y - owner.prevY) * alpha;
      if (!cam.circleVisible(x, y, 40) && !cam.circleVisible(ox, oy, owner.radius + 40)) continue;
      const width = Math.max(2 / cam.zoom, e.radius * 0.35);
      g.moveTo(ox, oy).lineTo(x, y).stroke({ width, color: owner.color, alpha: 0.3, cap: 'round' });
    }
  }

  /** Worried eyes on the shatter pieces, looking at their owner. */
  private drawPieceFaces(world: World, alpha: number): void {
    const g = this.pieceFaces;
    g.clear();
    if (world.ownedFragments === 0) return;
    const cam = this.camera;
    for (const e of world.fragments) {
      if (!e.alive || e.ownerId < 0 || e.radius * cam.zoom < 4) continue;
      const x = e.prevX + (e.x - e.prevX) * alpha;
      const y = e.prevY + (e.y - e.prevY) * alpha;
      if (!cam.circleVisible(x, y, e.radius)) continue;
      const owner = world.getPlayer(e.ownerId);
      if (!owner) continue;
      const dx = owner.x - e.x;
      const dy = owner.y - e.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      drawPieceEyes(g, x, y, e.radius, dx / d, dy / d);
    }
  }

  private pushContact(count: number, x: number, y: number, radius: number): number {
    if (count >= 8) return count;
    let c = this.contacts[count];
    if (!c) {
      c = { x: 0, y: 0, radius: 0 };
      this.contacts[count] = c;
    }
    c.x = x;
    c.y = y;
    c.radius = radius;
    return count + 1;
  }

  /**
   * Adds a liquid neck. Past MAX_LINKS, a closer one (smaller gap) replaces
   * the farthest; the first `fixed` links (droplets) always stay.
   */
  private pushLink(count: number, x: number, y: number, radius: number, spread: number, reach: number, gap: number, fixed = 0): number {
    let index = count;
    if (count >= MAX_LINKS) {
      index = -1;
      let worst = gap;
      for (let i = fixed; i < count; i++) {
        if (this.linkGaps[i] > worst) {
          worst = this.linkGaps[i];
          index = i;
        }
      }
      if (index < 0) return count;
    }
    let l = this.links[index];
    if (!l) {
      l = { x: 0, y: 0, radius: 0, spread: 0, reach: 0 };
      this.links[index] = l;
    }
    l.x = x;
    l.y = y;
    l.radius = radius;
    l.spread = spread;
    l.reach = reach;
    this.linkGaps[index] = gap;
    return index === count ? count + 1 : count;
  }

  /** Droplets come off the tails of a moving body, more of them when it is fast or boosts. */
  private spawnDrip(p: Player, v: SlimeVisual, x: number, y: number, dt: number, referenceSpeed: number, screenRadius: number): void {
    const speed = Math.sqrt(p.vx * p.vx + p.vy * p.vy);
    const k = speed / Math.max(1, referenceSpeed);
    if (screenRadius < 10 || k < 0.45) return;
    v.dripTimer -= dt * (k + (p.boosting ? 1.2 : 0));
    if (v.dripTimer > 0) return;
    v.dripTimer = 0.55 + Math.random() * 0.6;
    if (this.drips.length >= MAX_DRIPS) return;
    const side = Math.random() < 0.5 ? -1 : 1;
    const back = Math.atan2(-p.vy, -p.vx) + side * 0.38;
    const R = v.jelly.radius;
    const d = v.jelly.edge(back) * R * 0.9;
    this.drips.push({
      x: x + Math.cos(back) * d,
      y: y + Math.sin(back) * d,
      vx: p.vx * 0.5,
      vy: p.vy * 0.5,
      radius: R * (0.11 + Math.random() * 0.05),
      age: 0,
      life: DRIP_LIFE,
      ownerId: p.id,
      color: p.color,
    });
  }

  /** Droplets drift, slow down and fade. */
  private updateDrips(dt: number): void {
    const drips = this.drips;
    let kept = 0;
    const drag = Math.exp(-1.5 * dt);
    for (let i = 0; i < drips.length; i++) {
      const d = drips[i];
      d.age += dt;
      if (d.age >= d.life) continue;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.vx *= drag;
      d.vy *= drag;
      drips[kept++] = d;
    }
    drips.length = kept;
  }

  /** Absorbed players: they stretch toward the absorber and merge into it. */
  private drawGhosts(world: World, alpha: number, dt: number): void {
    if (this.ghosts.length === 0) return;
    const g = this.bodies;
    const alive: PlayerGhost[] = [];
    for (const gh of this.ghosts) {
      gh.age += dt;
      if (gh.age >= gh.duration) continue;
      alive.push(gh);
      const t = gh.age / gh.duration;
      const a = world.getPlayer(gh.absorberId);
      const tx = a ? a.prevX + (a.x - a.prevX) * alpha : gh.x;
      const ty = a ? a.prevY + (a.y - a.prevY) * alpha : gh.y;
      const k = Math.min(1, t * t * 1.4);
      gh.x += (tx - gh.x) * k;
      gh.y += (ty - gh.y) * k;
      gh.jelly.update(dt, {
        x: gh.x,
        y: gh.y,
        radius: gh.radius * (1 - 0.85 * t),
        vx: 0,
        vy: 0,
        gx: 0,
        gy: 0,
        referenceSpeed: 1,
        boosting: false,
        contacts: this.contacts,
        contactCount: 0,
        stretchToX: tx,
        stretchToY: ty,
        stretchAmount: Math.min(1, t * 1.5),
      });
      const av = this.visuals.get(gh.absorberId);
      const intoRadius = av ? av.jelly.radius : a ? a.radius : 0;
      drawSlimeGhost(g, gh.jelly, gh.x, gh.y, gh.color, 1 - t * 0.3, tx, ty, intoRadius);
    }
    this.ghosts = alive;
  }

  /** Screen-space parts: the level badge on each body and the names under them. */
  private drawOverlays(players: readonly Player[], alpha: number, localId: number): void {
    const cam = this.camera;
    const b = this.badges;
    b.clear();
    let names = 0;
    let badges = 0;
    const resolution = Math.min(3, window.devicePixelRatio || 1) * 1.5;
    for (const p of players) {
      const v = this.visuals.get(p.id);
      if (!v) continue;
      const R = v.jelly.radius;
      const screenR = R * cam.zoom;
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const y = p.prevY + (p.y - p.prevY) * alpha;

      if (screenR >= 9 && this.cfg.compression.enabled) {
        // Level badge: a numbered gem on the top right of the body.
        const d = v.jelly.edge(BADGE_ANGLE) * R * 0.88;
        const bx = cam.worldToScreenX(x + Math.cos(BADGE_ANGLE) * d);
        const by = cam.worldToScreenY(y + Math.sin(BADGE_ANGLE) * d);
        const br = Math.max(7.5, Math.min(17, screenR * 0.24));
        const color = levelColor(p.compressionLevel, this.time);
        b.circle(bx, by, br + 2).fill({ color: BADGE_RING });
        b.circle(bx, by, br).fill({ color });
        b.ellipse(bx - br * 0.25, by - br * 0.42, br * 0.45, br * 0.2).fill({ color: 0xffffff, alpha: 0.45 });
        let t = this.badgeTexts[badges];
        if (!t) {
          t = new Text({
            text: '',
            style: { fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif', fontSize: 14, fontWeight: '900', fill: 0xffffff },
            resolution,
          });
          t.anchor.set(0.5);
          this.badgeTexts[badges] = t;
          this.labelLayer.addChild(t);
        }
        badges++;
        const text = String(p.compressionLevel);
        if (t.text !== text) t.text = text;
        t.position.set(bx, by + br * 0.04);
        t.scale.set((br / 9.5) * (text.length > 1 ? 0.8 : 1));
        t.tint = textOn(color);
        t.visible = true;
      }

      if (screenR >= 9 && p.id !== localId) {
        let label = this.labels[names];
        if (!label) {
          label = new Text({
            text: '',
            style: {
              fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
              fontSize: 13,
              fontWeight: '800',
              fill: 0xffffff,
              stroke: { color: 0x120a2e, width: 4, join: 'round' },
            },
            resolution,
          });
          label.anchor.set(0.5, 0);
          this.labels[names] = label;
          this.labelLayer.addChild(label);
        }
        names++;
        if (label.text !== p.name) label.text = p.name;
        const bottom = v.jelly.edge(Math.PI / 2) * R;
        label.position.set(cam.worldToScreenX(x), cam.worldToScreenY(y + bottom) + 3);
        label.scale.set(Math.max(0.8, Math.min(1.3, screenR / 40)));
        label.alpha = Math.min(1, (screenR - 9) / 6);
        label.visible = true;
      }
    }
    for (let i = names; i < this.labels.length; i++) this.labels[i].visible = false;
    for (let i = badges; i < this.badgeTexts.length; i++) this.badgeTexts[i].visible = false;
  }
}
