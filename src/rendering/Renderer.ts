import { Application, Container, Graphics, Text } from 'pixi.js';
// Shader and particle code without eval(), so the game also runs under a
// strict Content Security Policy (for example inside an embedding frame).
import 'pixi.js/unsafe-eval';
import type { GameEvent } from '../core/Events';
import type { GameConfig } from '../core/GameConfig';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { canAbsorb } from '../physics/CollisionSystem';
import { Camera } from './Camera';
import { darken, lerpColor, luminance, playerColor } from './Colors';
import { Effects } from './Effects';
import { GravityFieldRenderer, type FieldRing } from './GravityFieldRenderer';
import { GridRenderer, type WarpSource } from './GridRenderer';
import { JellyBody, type JellyContact, type JellyInput } from './JellyRenderer';
import { NeutralRenderer } from './NeutralRenderer';

interface PlayerVisual {
  jelly: JellyBody;
  color: number;
}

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

/** Where the camera should look. */
export interface ViewTarget {
  x: number;
  y: number;
  halfHeight: number;
  snap?: boolean;
}

const REPULSE_COLOR = 0x4fb6e8;
const THREAT_COLOR = 0xe74c55;
const SHATTER_COLOR = 0xe74c55;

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
  private readonly grid: GridRenderer;
  private readonly field = new GravityFieldRenderer();
  private readonly neutrals = new NeutralRenderer();
  /** Thin lines from shatter pieces to their owner while they return. */
  private readonly tethers = new Graphics();
  private readonly bodies = new Graphics();
  private readonly effects = new Effects();

  private readonly visuals = new Map<number, PlayerVisual>();
  private ghosts: PlayerGhost[] = [];
  private readonly rings: FieldRing[] = [];
  private readonly warpSources: WarpSource[] = [];
  private readonly contacts: JellyContact[] = [];
  private readonly labels: Text[] = [];
  private readonly sorted: Player[] = [];
  private readonly neighbors: number[] = [];
  private time = 0;

  constructor(cfg: GameConfig) {
    this.cfg = cfg;
    this.camera = new Camera(cfg);
    this.grid = new GridRenderer(cfg);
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
      this.grid.graphics,
      this.field.graphics,
      this.tethers,
      this.neutrals.container,
      this.bodies,
      this.effects.graphics,
    );
    this.app.stage.addChild(this.worldLayer, this.labelLayer);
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
    }
  }

  /** Effects and jelly reactions for the events of the last ticks. */
  handleEvents(events: readonly GameEvent[], world: World): void {
    const cam = this.camera;
    for (const e of events) {
      switch (e.type) {
        case 'absorb': {
          const absorber = world.getPlayer(e.absorberId);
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
              const av = this.visuals.get(absorber.id);
              if (av) {
                const dx = e.x - absorber.x;
                const dy = e.y - absorber.y;
                const d = Math.sqrt(dx * dx + dy * dy) || 1;
                av.jelly.kick(dx / d, dy / d, 2.2, 2);
                av.jelly.pulse(0.6);
              }
              this.effects.ring(absorber.x, absorber.y, absorber.radius, absorber.radius * 2.2, 0.45, darken(playerColor(absorber.mass, absorber.compressionLevel, this.cfg), 0.1), 2.5, 0.6);
            }
          } else if (cam.circleVisible(e.x, e.y, e.preyRadius, 60)) {
            this.neutrals.addGhost(e.x, e.y, e.preyRadius, e.preyColor, e.absorberId);
            if (absorber) {
              const av = this.visuals.get(absorber.id);
              if (av) {
                const dx = e.x - absorber.x;
                const dy = e.y - absorber.y;
                const d = Math.sqrt(dx * dx + dy * dy) || 1;
                av.jelly.kick(dx / d, dy / d, Math.min(1.2, (e.mass / absorber.mass) * 12), 3);
              }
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
          const color = p ? playerColor(p.mass, p.compressionLevel, this.cfg) : 0x397de0;
          this.effects.ring(e.x, e.y, e.radius, e.radius * 7, 0.8, color, 4, 0.9);
          this.effects.ring(e.x, e.y, e.radius * 0.5, e.radius * 4, 0.55, 0xffffff, 6, 0.9, true);
          this.effects.burst(e.x, e.y, 18, e.radius * 6, 3, color, 0.6);
          break;
        }
        case 'shatter': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          if (v) {
            v.jelly.kick(e.nx, e.ny, 2.5 + 5 * e.fraction, 2);
            v.jelly.pulse(1.2 + 2 * e.fraction);
            v.jelly.flash = Math.max(v.jelly.flash, 0.5);
          }
          const r = p ? p.radius : 20;
          const color = v ? v.color : SHATTER_COLOR;
          this.effects.ring(e.x, e.y, r, r * (2.5 + 4 * e.fraction), 0.5, SHATTER_COLOR, 3, 0.8);
          this.effects.burst(e.x, e.y, 8 + Math.round(20 * e.fraction), 200 + e.impactSpeed * 0.4, 3, color, 0.55);
          break;
        }
        case 'regroup': {
          const p = world.getPlayer(e.playerId);
          const v = this.visuals.get(e.playerId);
          if (v) v.jelly.pulse(0.8);
          if (p) this.effects.ring(p.x, p.y, p.radius * 1.8, p.radius, 0.35, v ? v.color : 0x397de0, 2.5, 0.7);
          break;
        }
        case 'repulse': {
          const p = world.getPlayer(e.playerId);
          this.effects.ring(e.x, e.y, p ? p.radius : 10, e.radius, 0.45, REPULSE_COLOR, 3, 0.9, true);
          const v = this.visuals.get(e.playerId);
          if (v) v.jelly.pulse(1.6);
          break;
        }
        case 'spawn': {
          const p = world.getPlayer(e.playerId);
          if (p) this.effects.ring(p.x, p.y, p.radius * 3, p.radius, 0.5, 0x397de0, 2, 0.5);
          break;
        }
        default:
          break;
      }
    }
  }

  render(world: World, alpha: number, dt: number, localId: number, view: ViewTarget): void {
    this.checkResize();
    this.time += dt;
    const cfg = this.cfg;
    const cam = this.camera;
    cam.update(dt, view.x, view.y, view.halfHeight, view.snap);
    this.worldLayer.scale.set(cam.zoom);
    this.worldLayer.position.set(cam.viewWidth / 2 - cam.x * cam.zoom, cam.viewHeight / 2 - cam.y * cam.zoom);

    const local = world.getPlayer(localId) ?? null;
    const ratio = cfg.absorption.ratio;

    // Visible players, light to heavy (heavier bodies on top).
    const sorted = this.sorted;
    sorted.length = 0;
    let ringCount = 0;
    this.warpSources.length = 0;
    for (const p of world.players) {
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const y = p.prevY + (p.y - p.prevY) * alpha;
      const range = p.gravityRange;
      if (range > 0 && cam.circleVisible(x, y, range)) {
        this.addRing(p, x, y, range, local, ratio, ringCount++);
        if (this.warpSources.length < 24) {
          this.warpSources.push({
            x,
            y,
            range,
            radius: p.radius,
            strength: cfg.render.gridWarpStrength * 0.45 * p.radius * Math.sqrt(p.gravityMultiplier),
          });
        }
      }
      if (cam.circleVisible(x, y, p.radius * 2, 20)) sorted.push(p);
    }
    sorted.sort((a, b) => a.mass - b.mass);

    this.grid.draw(cam, this.warpSources);
    this.field.draw(cam, this.rings, ringCount);
    this.drawTethers(world, alpha);
    this.neutrals.draw(
      world,
      cam,
      alpha,
      dt,
      (id) => {
        const p = world.getPlayer(id);
        return p ? { x: p.prevX + (p.x - p.prevX) * alpha, y: p.prevY + (p.y - p.prevY) * alpha } : null;
      },
      (id) => this.ownerColor(world, id),
    );

    // Player bodies.
    const g = this.bodies;
    g.clear();
    this.drawGhosts(world, alpha, dt);
    for (const p of sorted) this.drawPlayer(world, p, alpha, dt, p.id === localId, ratio);

    // Forget visuals of players that are gone.
    if (this.visuals.size > world.players.length + 8) {
      for (const id of this.visuals.keys()) if (!world.getPlayer(id)) this.visuals.delete(id);
    }

    this.effects.update(dt);
    this.effects.draw(cam);
    this.drawLabels(sorted, alpha, localId);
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
    ring.width = 1.2;
    let a = 0.12;
    if (local && p.id === local.id) {
      a = 0.24;
    } else if (local) {
      const dx = p.x - local.x;
      const dy = p.y - local.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      // 1 when the local player is inside the range, fading with distance.
      const relevance = Math.max(0.2, Math.min(1, 1 - (d - range) / (range * 1.2)));
      if (p.mass >= local.mass * ratio) {
        ring.color = THREAT_COLOR;
        a = 0.08 + 0.22 * relevance;
      } else {
        a = 0.12 * relevance;
      }
    }
    // Rings that are small on screen add only clutter.
    const screenRange = range * this.camera.zoom;
    if (screenRange < 50) a *= screenRange / 50;
    ring.alpha = a;
  }

  private drawPlayer(world: World, p: Player, alpha: number, dt: number, isLocal: boolean, ratio: number): void {
    const cfg = this.cfg;
    const x = p.prevX + (p.x - p.prevX) * alpha;
    const y = p.prevY + (p.y - p.prevY) * alpha;
    let v = this.visuals.get(p.id);
    if (!v) {
      const points = Math.max(32, Math.min(64, cfg.render.jellyPoints));
      v = { jelly: new JellyBody(points, p.radius, (p.id * 2.399) % (Math.PI * 2)), color: 0 };
      this.visuals.set(p.id, v);
    }
    const color = playerColor(p.mass, p.compressionLevel, cfg);
    v.color = color;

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
    const n = world.hash.query(p.x, p.y, p.radius + 40, this.neighbors);
    for (let k = 0; k < n && contactCount < 8; k++) {
      const e = world.entities[this.neighbors[k]];
      if (!e || e.kind !== Kind.Neutral || p.mass >= e.mass * ratio) continue;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const rs = reach + e.radius;
      if (dx * dx + dy * dy > rs * rs) continue;
      contactCount = this.pushContact(contactCount, e.prevX + (e.x - e.prevX) * alpha, e.prevY + (e.y - e.prevY) * alpha, e.radius);
    }

    const input: JellyInput = {
      x,
      y,
      radius: p.radius,
      vx: p.vx,
      vy: p.vy,
      gx: p.gx,
      gy: p.gy,
      referenceSpeed: p.maxSpeed || cfg.movement.baseSpeed,
      boosting: p.boosting,
      contacts: this.contacts,
      contactCount,
    };
    v.jelly.update(dt, input);

    let fill = color;
    if (v.jelly.flash > 0) fill = lerpColor(color, 0xffffff, v.jelly.flash * 0.8);
    let fillAlpha = 1;
    if (p.spawnProtection > 0) fillAlpha = 0.5 + 0.35 * Math.abs(Math.sin(this.time * 9));

    const g = this.bodies;
    v.jelly.tracePath(g, x, y);
    g.fill({ color: fill, alpha: fillAlpha });
    if (isLocal) {
      v.jelly.tracePath(g, x, y);
      g.stroke({ width: 2 / this.camera.zoom, color: darken(color, 0.35), alpha: 0.55 });
    }
    if (p.repulseProtection > 0) {
      g.circle(x, y, v.jelly.radius * 1.3).stroke({ width: 2 / this.camera.zoom, color: REPULSE_COLOR, alpha: 0.6 * Math.min(1, p.repulseProtection * 2) });
    }
    if (p.regroupTimer > 0) {
      // Regroup countdown: the arc shrinks until the pieces are back.
      const left = Math.min(1, p.regroupTimer / cfg.shatter.regroupTime);
      const r = v.jelly.radius * 1.35 + 3 / this.camera.zoom;
      const start = -Math.PI / 2;
      g.moveTo(x + Math.cos(start) * r, y + Math.sin(start) * r)
        .arc(x, y, r, start, start + left * Math.PI * 2)
        .stroke({ width: 3 / this.camera.zoom, color: SHATTER_COLOR, alpha: 0.75 });
    }
  }

  /** The visual color of a player, for its shatter pieces (null if it is gone). */
  private ownerColor(world: World, id: number): number | null {
    const v = this.visuals.get(id);
    if (v) return v.color;
    const p = world.getPlayer(id);
    return p ? playerColor(p.mass, p.compressionLevel, this.cfg) : null;
  }

  /** Lines that show which player the flying pieces belong to. */
  private drawTethers(world: World, alpha: number): void {
    const g = this.tethers;
    g.clear();
    if (world.ownedFragments === 0) return;
    const cam = this.camera;
    const width = 1.5 / cam.zoom;
    for (const e of world.fragments) {
      if (!e.alive || e.ownerId < 0) continue;
      const owner = world.getPlayer(e.ownerId);
      if (!owner) continue;
      const x = e.prevX + (e.x - e.prevX) * alpha;
      const y = e.prevY + (e.y - e.prevY) * alpha;
      const ox = owner.prevX + (owner.x - owner.prevX) * alpha;
      const oy = owner.prevY + (owner.y - owner.prevY) * alpha;
      if (!cam.circleVisible(x, y, 40) && !cam.circleVisible(ox, oy, owner.radius + 40)) continue;
      const color = this.ownerColor(world, owner.id) ?? 0x397de0;
      g.moveTo(ox, oy).lineTo(x, y).stroke({ width, color, alpha: 0.28 });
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
      gh.jelly.tracePath(g, gh.x, gh.y);
      g.fill({ color: gh.color, alpha: 1 - t * 0.3 });
    }
    this.ghosts = alive;
  }

  private drawLabels(players: readonly Player[], alpha: number, localId: number): void {
    const cam = this.camera;
    let used = 0;
    for (const p of players) {
      const screenR = p.radius * cam.zoom;
      if (screenR < 15 || p.id === localId) continue;
      let label = this.labels[used];
      if (!label) {
        label = new Text({
          text: '',
          style: { fontFamily: 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif', fontSize: 13, fontWeight: '600', fill: 0xffffff },
          resolution: Math.min(3, window.devicePixelRatio || 1) * 1.5,
        });
        label.anchor.set(0.5);
        this.labels[used] = label;
        this.labelLayer.addChild(label);
      }
      used++;
      if (label.text !== p.name) label.text = p.name;
      const x = p.prevX + (p.x - p.prevX) * alpha;
      const y = p.prevY + (p.y - p.prevY) * alpha;
      label.position.set(cam.worldToScreenX(x), cam.worldToScreenY(y));
      label.scale.set(Math.max(0.75, Math.min(1.4, screenR / 42)));
      const color = this.visuals.get(p.id)?.color ?? 0x397de0;
      label.tint = luminance(color) > 0.62 ? 0x1f2933 : 0xffffff;
      label.alpha = Math.min(1, (screenR - 15) / 8);
      label.visible = true;
    }
    for (let i = used; i < this.labels.length; i++) this.labels[i].visible = false;
  }
}
