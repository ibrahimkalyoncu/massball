import type { Graphics } from 'pixi.js';

/** Another body this one touches; the jelly flattens against it. */
export interface JellyContact {
  x: number;
  y: number;
  radius: number;
}

export interface JellyInput {
  x: number;
  y: number;
  radius: number;
  vx: number;
  vy: number;
  /** Net gravitational acceleration on the body. */
  gx: number;
  gy: number;
  /** Speed that counts as "fast" for stretching. */
  referenceSpeed: number;
  boosting: boolean;
  contacts: readonly JellyContact[];
  contactCount: number;
  /** 0..1: stone mode. The body is stiff (little wobble) and gets a faceted outline. */
  stone?: number;
  /** For an absorbed body: the point it is pulled into, and how far the absorption is (0..1). */
  stretchToX?: number;
  stretchToY?: number;
  stretchAmount?: number;
}

const SPRING = 160;
const DAMPING = 10;
const NEIGHBOR = 70;
const MAX_SUBSTEP = 1 / 120;
/** The two tails sit this far (radians) to each side of straight behind. */
const TAIL_SPREAD = 0.38;
const TAIL_COS = Math.cos(TAIL_SPREAD);
const TAIL_SIN = Math.sin(TAIL_SPREAD);
const TAIL_SHARPNESS = 26;
const POD_SHARPNESS = 7;

/** Bite mark: seconds it stays, then seconds until the goo has flowed back. */
const BITE_HOLD = 0.3;
const BITE_HEAL = 0.9;
/** Radius of the bite (the round mouth that cut it), in body radii. */
const BITE_MOUTH = 0.65;
/** Tooth marks along the cut edge: depth in body radii, and scallops per side of the middle. */
const TOOTH_DEPTH = 0.075;
const TOOTH_SCALLOPS = 2;
/** Samples along each outline curve that the bite cuts (the tooth marks need them). */
const BITE_SAMPLES = 6;

/**
 * A procedural liquid body: N perimeter points, each with a radial offset
 * (as a fraction of the radius) driven by a damped spring toward a target
 * shape. The target shape comes from movement (stretch, two tails behind and
 * a bulge in front), acceleration, gravity, contacts, boost and absorption,
 * plus slow lumps that drift around the outline. Neighbor coupling keeps the
 * outline smooth, and the springs make it wobble after impacts.
 *
 * This is presentation only. The physics always uses the circle radius.
 */
export class JellyBody {
  readonly n: number;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;
  private readonly angle: Float32Array;
  private readonly off: Float32Array;
  private readonly vel: Float32Array;
  private readonly target: Float32Array;

  /** Displayed radius; it springs toward the physical radius (collapse animation). */
  radius: number;
  private radiusVel = 0;
  private readonly phase: number;
  private time = 0;
  private svx = 0;
  private svy = 0;
  private sax = 0;
  private say = 0;
  /** 0..1 white flash (compression). */
  flash = 0;
  /** Bite mark: the side it faces (unit vector), its depth now and at the start (body radii), its age (s; < 0 = none). */
  private biteX = 1;
  private biteY = 0;
  private biteDepth = 0;
  private biteStart = 0;
  private biteAge = -1;
  /** 0..1: how sharp the tooth marks are (they smooth out first while the bite heals). */
  private teeth = 0;
  /** Cosine of the half-width of the bite seen from the middle, with a margin (curves inside it are sampled finely). */
  private biteCos = 1;

  constructor(points: number, radius: number, phase: number) {
    this.n = points;
    this.cos = new Float32Array(points);
    this.sin = new Float32Array(points);
    this.angle = new Float32Array(points);
    this.off = new Float32Array(points);
    this.vel = new Float32Array(points);
    this.target = new Float32Array(points);
    for (let i = 0; i < points; i++) {
      const a = (i / points) * Math.PI * 2;
      this.angle[i] = a;
      this.cos[i] = Math.cos(a);
      this.sin[i] = Math.sin(a);
    }
    this.radius = radius;
    this.phase = phase;
  }

  /** Pushes the points that face (dirX, dirY) outward (positive) or inward (negative). */
  kick(dirX: number, dirY: number, strength: number, sharpness = 2): void {
    for (let i = 0; i < this.n; i++) {
      const c = this.cos[i] * dirX + this.sin[i] * dirY;
      if (c > 0) this.vel[i] += strength * Math.pow(c, sharpness);
    }
  }

  /** Uniform pulse of all points. */
  pulse(strength: number): void {
    for (let i = 0; i < this.n; i++) this.vel[i] += strength;
  }

  /** Adds velocity to the displayed radius (negative = collapse). */
  radiusImpulse(v: number): void {
    this.radiusVel += v;
  }

  /**
   * A bite out of the side that faces (dirX, dirY): a round piece with tooth
   * marks, `depth` body radii deep. It stays a moment, then the goo flows
   * back and the body wobbles.
   */
  bite(dirX: number, dirY: number, depth: number): void {
    const d = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
    this.biteX = dirX / d;
    this.biteY = dirY / d;
    this.biteStart = depth;
    this.biteDepth = depth;
    this.biteAge = 0;
    this.teeth = 1;
  }

  private updateBite(dt: number): void {
    if (this.biteAge < 0) return;
    this.biteAge += dt;
    const heal = (this.biteAge - BITE_HOLD) / BITE_HEAL;
    if (heal >= 1) {
      this.biteAge = -1;
      this.biteDepth = 0;
      this.teeth = 0;
      // The last of the goo flows in and the side bulges out a little.
      this.kick(this.biteX, this.biteY, 1.4, 4);
      return;
    }
    const k = heal <= 0 ? 1 : 1 - heal * heal * (3 - 2 * heal);
    this.biteDepth = this.biteStart * k;
    this.teeth = heal <= 0 ? 1 : Math.max(0, 1 - heal * 2.5);
    const cd = 1 + BITE_MOUTH - this.biteDepth;
    const half = Math.acos(Math.min(1, (1 + cd * cd - BITE_MOUTH * BITE_MOUTH) / (2 * cd)));
    this.biteCos = Math.cos(half + (Math.PI * 2) / this.n);
  }

  /**
   * The outline factor `rf` (distance / radius) in direction (ux, uy) after
   * the bite: the round cut with tooth marks along its edge.
   */
  private carve(ux: number, uy: number, rf: number): number {
    const depth = this.biteDepth;
    if (depth <= 0.002) return rf;
    const bx = this.biteX;
    const by = this.biteY;
    const dot = ux * bx + uy * by;
    if (dot <= 0) return rf;
    // The cut is a disk of radius BITE_MOUTH whose center lies cd out along the bite side.
    const cd = 1 + BITE_MOUTH - depth;
    const uc = dot * cd;
    const disc = uc * uc - (cd * cd - BITE_MOUTH * BITE_MOUTH);
    if (disc <= 0) return rf;
    let cut = uc - Math.sqrt(disc);
    if (this.teeth > 0) {
      // Scallops: |sin| gives round tooth marks with sharp ridges of goo between them.
      const half = Math.acos(Math.min(1, (1 + cd * cd - BITE_MOUTH * BITE_MOUTH) / (2 * cd)));
      const q = Math.atan2(bx * uy - by * ux, dot) / Math.max(1e-3, half);
      if (q > -1 && q < 1) cut -= TOOTH_DEPTH * this.teeth * (1 - q * q * 0.5) * Math.abs(Math.sin(q * Math.PI * TOOTH_SCALLOPS));
    }
    return cut < rf ? Math.max(0.05, cut) : rf;
  }

  update(dt: number, input: JellyInput): void {
    this.time += dt;
    this.updateBite(dt);
    const n = this.n;
    const cos = this.cos;
    const sin = this.sin;
    const target = this.target;

    // Displayed radius: an underdamped spring, so a sudden change of the
    // physical radius (compression) collapses with a visible overshoot.
    const rk = 140;
    const rc = 11;
    this.radiusVel += ((input.radius - this.radius) * rk - this.radiusVel * rc) * dt;
    this.radius += this.radiusVel * dt;
    if (this.radius < 0.5) this.radius = 0.5;

    // Smoothed velocity and acceleration.
    const f = 1 - Math.exp(-12 * dt);
    const pvx = this.svx;
    const pvy = this.svy;
    this.svx += (input.vx - this.svx) * f;
    this.svy += (input.vy - this.svy) * f;
    if (dt > 0) {
      const ax = (this.svx - pvx) / dt;
      const ay = (this.svy - pvy) / dt;
      const fa = 1 - Math.exp(-8 * dt);
      this.sax += (ax - this.sax) * fa;
      this.say += (ay - this.say) * fa;
    }
    if (this.flash > 0) this.flash = Math.max(0, this.flash - dt * 3);

    // Stone: the soft parts of the shape mostly stop.
    const stone = input.stone ?? 0;
    const soft = 1 - 0.8 * stone;

    // Movement: stretch along the velocity, a longer tail behind.
    const speed = Math.sqrt(this.svx * this.svx + this.svy * this.svy);
    const ref = Math.max(1, input.referenceSpeed);
    let stretch = (Math.min(0.32, (speed / ref) * 0.11) + (input.boosting ? 0.07 : 0)) * soft;
    const ux = speed > 1e-3 ? this.svx / speed : 0;
    const uy = speed > 1e-3 ? this.svy / speed : 0;

    // Acceleration: the body lags behind (inertia).
    const acc = Math.sqrt(this.sax * this.sax + this.say * this.say);
    const lag = Math.min(0.12, (acc / (ref * 6)) * 0.12) * soft;
    const ax = acc > 1e-3 ? this.sax / acc : 0;
    const ay = acc > 1e-3 ? this.say / acc : 0;

    // Gravity: tidal stretch toward the net pull.
    const gAcc = Math.sqrt(input.gx * input.gx + input.gy * input.gy);
    const tidal = Math.min(0.16, (gAcc / (ref * 4)) * 0.16) * soft;
    const gxn = gAcc > 1e-3 ? input.gx / gAcc : 0;
    const gyn = gAcc > 1e-3 ? input.gy / gAcc : 0;

    // Absorption: stretch toward the absorber.
    const sAmount = input.stretchAmount ?? 0;
    let sx = 0;
    let sy = 0;
    if (sAmount > 0 && input.stretchToX !== undefined && input.stretchToY !== undefined) {
      const dx = input.stretchToX - input.x;
      const dy = input.stretchToY - input.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > 1e-3) {
        sx = dx / d;
        sy = dy / d;
      }
      stretch *= 1 - sAmount;
    }

    // Goo: two thin tails that trail behind the movement (top-down, so
    // "behind" is the only direction they can go) and a bulge that reaches
    // forward. Both grow with speed.
    const t = this.time;
    const p = this.phase;
    const sr = Math.min(1.5, speed / ref);
    const tail = Math.min(0.26, sr * 0.17) * (input.boosting ? 1.3 : 1) * (1 - sAmount) * soft;
    const tail1 = tail * (0.75 + 0.3 * Math.sin(t * 2.1 + p));
    const tail2 = tail * 0.7 * (0.75 + 0.3 * Math.sin(t * 2.6 + p * 1.9 + 2));
    const pod = Math.min(0.1, sr * 0.07) * (1 - sAmount) * soft;
    const t1x = -ux * TAIL_COS + uy * TAIL_SIN;
    const t1y = -uy * TAIL_COS - ux * TAIL_SIN;
    const t2x = -ux * TAIL_COS - uy * TAIL_SIN;
    const t2y = -uy * TAIL_COS + ux * TAIL_SIN;
    const angle = this.angle;

    let mean = 0;
    for (let i = 0; i < n; i++) {
      const c = cos[i];
      const s = sin[i];
      const a = angle[i];
      const cu = c * ux + s * uy;
      const ca = c * ax + s * ay;
      const cg = c * gxn + s * gyn;
      let v =
        stretch * (cu * cu - 0.5) -
        stretch * 0.35 * cu -
        lag * ca +
        tidal * (cg * cg - 0.5) +
        tidal * 0.35 * cg +
        // Slow lumps that drift around the outline: the body is never round.
        soft *
          (0.035 * Math.sin(2 * a + p + t * 0.5) +
            0.05 * Math.sin(3 * a + p * 1.7 - t * 0.8) +
            0.028 * Math.sin(5 * a + p * 2.9 + t * 1.2) +
            0.014 * Math.sin(t * 2.3 + p + i * 0.9));
      if (stone > 0) {
        // Facets: |sin| has sharp creases, so the outline looks cut like a rock.
        // (2/pi is the mean of |sin|, so the size stays the same.)
        v += stone * (0.05 * (Math.abs(Math.sin(3.5 * a + p)) - 2 / Math.PI) + 0.03 * (Math.abs(Math.sin(2.5 * a + p * 1.3)) - 2 / Math.PI));
      }
      if (tail > 0.002) {
        // Narrow bumps: exp((cos(angle) - 1) * k) is a bell over the angle.
        v += tail1 * Math.exp((c * t1x + s * t1y - 1) * TAIL_SHARPNESS);
        v += tail2 * Math.exp((c * t2x + s * t2y - 1) * TAIL_SHARPNESS);
        v += pod * Math.exp((cu - 1) * POD_SHARPNESS);
      }
      if (sAmount > 0) {
        const cs = c * sx + s * sy;
        v += sAmount * (cs > 0 ? cs * cs * 1.6 : cs * 0.25);
      }
      target[i] = v;
      mean += v;
    }

    // Flatten against contacts (the contact plane is weighted by the radii).
    const R = this.radius;
    for (let k = 0; k < input.contactCount; k++) {
      const o = input.contacts[k];
      const dx = o.x - input.x;
      const dy = o.y - input.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < 1e-3 || d > (R + o.radius) * 1.08) continue;
      const nx = dx / d;
      const ny = dy / d;
      const plane = (d * R) / (R + o.radius);
      for (let i = 0; i < n; i++) {
        const c = cos[i] * nx + sin[i] * ny;
        if (c <= 0.05) continue;
        const limit = plane / c / R - 1;
        if (target[i] > limit) {
          mean += limit - target[i];
          target[i] = limit;
        }
      }
    }

    // Keep the area about constant: what one side loses, the others gain.
    mean /= n;
    for (let i = 0; i < n; i++) target[i] -= mean;

    // Springs, with sub-steps for stability.
    const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
    const h = dt / steps;
    const off = this.off;
    const vel = this.vel;
    for (let step = 0; step < steps; step++) {
      for (let i = 0; i < n; i++) {
        const prev = off[i === 0 ? n - 1 : i - 1];
        const next = off[i === n - 1 ? 0 : i + 1];
        const a = (target[i] - off[i]) * SPRING - vel[i] * DAMPING + (prev + next - 2 * off[i]) * NEIGHBOR;
        vel[i] += a * h;
      }
      for (let i = 0; i < n; i++) {
        off[i] += vel[i] * h;
        if (off[i] < -0.85) {
          off[i] = -0.85;
          if (vel[i] < 0) vel[i] = 0;
        } else if (off[i] > 1.6) {
          off[i] = 1.6;
          if (vel[i] > 0) vel[i] = 0;
        }
      }
    }
  }

  /**
   * Distance from the center to the outline in direction `angle` (radians), as
   * a factor of the displayed radius. Details on the body (eyes, spots,
   * highlights) use it to stay inside the outline when the body deforms.
   */
  edge(angle: number): number {
    const n = this.n;
    let f = (angle / (Math.PI * 2)) * n;
    f -= Math.floor(f / n) * n;
    const i = Math.floor(f);
    const t = f - i;
    const a = this.off[i % n];
    const b = this.off[(i + 1) % n];
    const rf = 1 + a + (b - a) * t;
    return this.biteDepth > 0 ? this.carve(Math.cos(angle), Math.sin(angle), rf) : rf;
  }

  /**
   * Adds the outline as a closed polygon. It follows quadratic curves through
   * the midpoints of the perimeter points: with `fine`, each curve adds its
   * midpoint and its end (2n vertices), otherwise only its end (n vertices).
   * The vertices are computed here, because the adaptive curve subdivision of
   * the graphics library makes many more of them, and filling them costs time
   * on phones.
   */
  tracePath(g: Graphics, x: number, y: number, scale = 1, fine = true): void {
    if (this.biteDepth > 0) {
      this.traceBitten(g, x, y, scale, fine);
      return;
    }
    const n = this.n;
    const R = this.radius * scale;
    const cos = this.cos;
    const sin = this.sin;
    const off = this.off;
    const last = n - 1;
    let ax = x + cos[last] * R * (1 + off[last]);
    let ay = y + sin[last] * R * (1 + off[last]);
    let bx = x + cos[0] * R * (1 + off[0]);
    let by = y + sin[0] * R * (1 + off[0]);
    let mx = (ax + bx) * 0.5;
    let my = (ay + by) * 0.5;
    g.moveTo(mx, my);
    for (let i = 0; i < n; i++) {
      const j = i === last ? 0 : i + 1;
      ax = bx;
      ay = by;
      bx = x + cos[j] * R * (1 + off[j]);
      by = y + sin[j] * R * (1 + off[j]);
      const nx = (ax + bx) * 0.5;
      const ny = (ay + by) * 0.5;
      // Point of the curve (start m, control a, end n) at t = 0.5.
      if (fine) g.lineTo(0.25 * mx + 0.5 * ax + 0.25 * nx, 0.25 * my + 0.5 * ay + 0.25 * ny);
      if (i < last) g.lineTo(nx, ny);
      mx = nx;
      my = ny;
    }
    g.closePath();
  }

  /** tracePath with a bite: the curves near the bite get more points, and every point is cut by it. */
  private traceBitten(g: Graphics, x: number, y: number, scale: number, fine: boolean): void {
    const n = this.n;
    const R = this.radius * scale;
    const cos = this.cos;
    const sin = this.sin;
    const off = this.off;
    const last = n - 1;
    let ax = cos[last] * (1 + off[last]);
    let ay = sin[last] * (1 + off[last]);
    let bx = cos[0] * (1 + off[0]);
    let by = sin[0] * (1 + off[0]);
    let mx = (ax + bx) * 0.5;
    let my = (ay + by) * 0.5;
    this.cutVertex(g, x, y, R, mx, my, true);
    for (let i = 0; i < n; i++) {
      const j = i === last ? 0 : i + 1;
      ax = bx;
      ay = by;
      bx = cos[j] * (1 + off[j]);
      by = sin[j] * (1 + off[j]);
      const nx = (ax + bx) * 0.5;
      const ny = (ay + by) * 0.5;
      const near = cos[i] * this.biteX + sin[i] * this.biteY > this.biteCos;
      const samples = near ? BITE_SAMPLES : fine ? 2 : 1;
      for (let k = 1; k <= samples; k++) {
        if (k === samples && i === last) break;
        const t = k / samples;
        const u = 1 - t;
        this.cutVertex(g, x, y, R, u * u * mx + 2 * u * t * ax + t * t * nx, u * u * my + 2 * u * t * ay + t * t * ny, false);
      }
      mx = nx;
      my = ny;
    }
    g.closePath();
  }

  /** Adds the outline point (px, py) (in body radii from the middle) after the bite cut. */
  private cutVertex(g: Graphics, x: number, y: number, R: number, px: number, py: number, first: boolean): void {
    const rf = Math.sqrt(px * px + py * py);
    let vx = px;
    let vy = py;
    if (rf > 1e-6) {
      const f = this.carve(px / rf, py / rf, rf) / rf;
      vx *= f;
      vy *= f;
    }
    if (first) g.moveTo(x + vx * R, y + vy * R);
    else g.lineTo(x + vx * R, y + vy * R);
  }
}
