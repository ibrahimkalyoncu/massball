import { Particle, ParticleContainer, type Texture } from 'pixi.js';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import { FRAGMENT_TYPE, type Neutral } from '../entities/Particle';
import type { Camera } from './Camera';
import { createFoodTexture, FOOD_BODY_RADIUS } from './Textures';

interface Ghost {
  x: number;
  y: number;
  radius: number;
  color: number;
  targetId: number;
  age: number;
  duration: number;
}

/**
 * Neutral objects in a ParticleContainer (one draw call for thousands), as
 * glossy candy balls with a soft glow. Only the objects inside the view are
 * drawn. Small food gets a candy color; droplets and shatter pieces have the
 * color of the player they came from. Droplets stretch along their velocity,
 * heavy objects and pieces wobble. Absorbed objects are animated into the
 * absorber as short "ghosts".
 */
export class NeutralRenderer {
  readonly container: ParticleContainer;
  private readonly pool: Particle[] = [];
  private readonly texture: Texture;
  private ghosts: Ghost[] = [];
  private time = 0;

  constructor() {
    this.texture = createFoodTexture();
    this.container = new ParticleContainer({
      texture: this.texture,
      dynamicProperties: { position: true, vertex: true, rotation: true, color: true },
    });
  }

  clearGhosts(): void {
    this.ghosts.length = 0;
  }

  addGhost(x: number, y: number, radius: number, color: number, targetId: number): void {
    if (this.ghosts.length > 400) return;
    this.ghosts.push({ x, y, radius, color, targetId, age: 0, duration: 0.16 });
  }

  draw(
    world: World,
    cam: Camera,
    alpha: number,
    dt: number,
    positionOf: (id: number) => { x: number; y: number } | null,
  ): void {
    this.time += dt;
    const children = this.container.particleChildren;
    children.length = 0;
    let used = 0;
    const scaleBase = 1 / FOOD_BODY_RADIUS;
    const margin = 40;
    const left = cam.left - margin;
    const right = cam.right + margin;
    const top = cam.top - margin;
    const bottom = cam.bottom + margin;
    const minScreenRadius = 0.6 / cam.zoom;
    const ember = world.config.fire.emberColor;

    for (const e of world.entities) {
      if (e.kind === Kind.Player) continue;
      const x = e.prevX + (e.x - e.prevX) * alpha;
      const y = e.prevY + (e.y - e.prevY) * alpha;
      if (x < left || x > right || y < top || y > bottom) continue;

      const n = e as Neutral;
      const fragment = n.typeIndex === FRAGMENT_TYPE;
      const radius = Math.max(e.radius, minScreenRadius);
      let p = this.pool[used];
      if (!p) {
        p = new Particle({ texture: this.texture, anchorX: 0.5, anchorY: 0.5 });
        this.pool[used] = p;
      }
      used++;
      p.x = x;
      p.y = y;
      const speed = Math.sqrt(e.vx * e.vx + e.vy * e.vy);
      let sx = radius * scaleBase;
      let sy = sx;
      if (speed > 40) {
        const k = Math.min(0.7, speed / 900);
        sx *= 1 + k;
        sy /= Math.sqrt(1 + k);
        p.rotation = Math.atan2(e.vy, e.vx);
      } else if (e.mass >= 50 || fragment) {
        const w = (fragment ? 0.09 : 0.04) * Math.sin(this.time * (fragment ? 7 : 2.2) + n.phase);
        sx *= 1 + w;
        sy *= 1 - w;
        p.rotation = n.phase;
      } else {
        p.rotation = 0;
      }
      p.scaleX = sx;
      p.scaleY = sy;
      p.tint = e.color;
      // Embers of a burning body glow and flicker.
      if (e.color === ember) p.alpha = 0.7 + 0.3 * Math.sin(this.time * 18 + n.phase * 5);
      else p.alpha = !fragment && e.ownerImmune > 0 ? 0.8 : 1;
      children.push(p);
    }

    // Ghosts of absorbed objects, pulled into the absorber.
    const alive: Ghost[] = [];
    for (const gh of this.ghosts) {
      gh.age += dt;
      if (gh.age >= gh.duration) continue;
      const target = positionOf(gh.targetId);
      const t = gh.age / gh.duration;
      if (target) {
        const k = t * t;
        gh.x += (target.x - gh.x) * k;
        gh.y += (target.y - gh.y) * k;
      }
      alive.push(gh);
      let p = this.pool[used];
      if (!p) {
        p = new Particle({ texture: this.texture, anchorX: 0.5, anchorY: 0.5 });
        this.pool[used] = p;
      }
      used++;
      p.x = gh.x;
      p.y = gh.y;
      const s = Math.max(gh.radius, minScreenRadius) * scaleBase * (1 - t * 0.8);
      p.scaleX = s;
      p.scaleY = s;
      p.rotation = 0;
      p.tint = gh.color;
      p.alpha = 1 - t * 0.5;
      children.push(p);
    }
    this.ghosts = alive;
    this.container.update();
  }

  get visibleCount(): number {
    return this.container.particleChildren.length;
  }
}
