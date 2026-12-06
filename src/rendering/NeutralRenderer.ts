import { Graphics, Particle, ParticleContainer, Texture } from 'pixi.js';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Neutral } from '../entities/Particle';
import type { Camera } from './Camera';

const TEX_SIZE = 128;

function createCircleTexture(): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = TEX_SIZE;
  canvas.height = TEX_SIZE;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(TEX_SIZE / 2, TEX_SIZE / 2, TEX_SIZE / 2 - 2, 0, Math.PI * 2);
    ctx.fill();
  }
  return Texture.from(canvas);
}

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
 * Neutral objects in a ParticleContainer (one draw call for thousands).
 * Only the objects inside the view are drawn. Droplets stretch along their
 * velocity, heavy objects wobble a little. Absorbed objects are animated
 * into the absorber as short "ghosts".
 */
export class NeutralRenderer {
  readonly container: ParticleContainer;
  readonly powerUps = new Graphics();
  private readonly pool: Particle[] = [];
  private readonly texture: Texture;
  private ghosts: Ghost[] = [];
  private time = 0;

  constructor() {
    this.texture = createCircleTexture();
    this.container = new ParticleContainer({
      texture: this.texture,
      dynamicProperties: { position: true, vertex: true, rotation: true, color: true },
    });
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
    const scaleBase = 2 / (TEX_SIZE - 4);
    const margin = 40;
    const left = cam.left - margin;
    const right = cam.right + margin;
    const top = cam.top - margin;
    const bottom = cam.bottom + margin;
    const minScreenRadius = 0.6 / cam.zoom;

    const pu = this.powerUps;
    pu.clear();
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);

    for (const e of world.entities) {
      if (e.kind === Kind.Player) continue;
      const x = e.prevX + (e.x - e.prevX) * alpha;
      const y = e.prevY + (e.y - e.prevY) * alpha;
      if (x < left || x > right || y < top || y > bottom) continue;

      if (e.kind === Kind.PowerUp) {
        const r = e.radius;
        pu.circle(x, y, r * (1.5 + 0.35 * pulse)).stroke({ width: 1.5 / cam.zoom, color: 0x9252ce, alpha: 0.35 * (1 - pulse * 0.5) });
        pu.circle(x, y, r).fill({ color: 0x9252ce });
        pu.circle(x, y, r * 0.38).fill({ color: 0xffffff });
        continue;
      }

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
      } else if (e.mass >= 50) {
        const n = e as Neutral;
        const w = 0.04 * Math.sin(this.time * 2.2 + n.phase);
        sx *= 1 + w;
        sy *= 1 - w;
        p.rotation = n.phase;
      } else {
        p.rotation = 0;
      }
      p.scaleX = sx;
      p.scaleY = sy;
      p.tint = e.color;
      p.alpha = e.ownerImmune > 0 ? 0.75 : 1;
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
