import { liveScore } from '../core/Score';
import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { heavyEnoughFor } from '../physics/CollisionSystem';
import { playerMaxSpeed } from '../physics/MassModel';
import { shatterFraction } from '../systems/ShatterSystem';
import { BOT_STYLES, pickStyle, type BotStyle, type BotStyleId } from './BotStyles';

export interface Personality {
  /** Likes to chase players and to take risks. */
  aggression: number;
  /** Flees earlier and harder. */
  caution: number;
  /** Lower skill = slower reactions and noisier aim. */
  skill: number;
}

/** One bot: it keeps its name, style and personality across respawns. */
export class BotBrain {
  readonly name: string;
  readonly style: BotStyle;
  readonly personality: Personality;
  playerId = -1;
  respawnIn = 0;
  /** The points of the earlier lives in match `matchId` (systems/MatchSystem). */
  matchPoints = 0;
  matchId = -1;
  private thinkTimer = 0;
  private wanderAngle: number;
  private moveX = 0;
  private moveY = 0;
  private boost = false;
  /** Seconds left of a run-up: the bot boosts at a bigger player to catch fire and burn it. */
  private charge = 0;
  private chargeId = -1;
  /** Seconds left of a daydream: the bot drifts slowly and does not think. */
  private daydream = 0;
  /** The player it chased at the last think (-1: none). The style's focus keeps it on that one. */
  private preyId = -1;
  /**
   * Flame ring flight: the player it circles (-1: none), the turn direction
   * (1 or -1), and the world time when the lap should end.
   */
  private orbitId = -1;
  private orbitSign = 1;
  private orbitEnd = 0;

  constructor(name: string, style: BotStyle, personality: Personality, wanderAngle: number) {
    this.name = name;
    this.style = style;
    this.personality = personality;
    this.wanderAngle = wanderAngle;
  }

  /** True while the bot flies a flame ring around a player. */
  get orbiting(): boolean {
    return this.orbitId >= 0;
  }

  /** True while the bot daydreams. */
  get dreaming(): boolean {
    return this.daydream > 0;
  }

  /** Writes the bot's command for the next tick; re-plans a few times per second. */
  update(world: World, p: Player, dt: number): void {
    this.thinkTimer -= dt;
    if (this.charge > 0) this.charge -= dt;
    if (this.daydream > 0) this.daydream -= dt;
    // A flame ring needs a steady curve: it steers every tick.
    if (!(this.orbitId >= 0 && this.orbit(world, p)) && this.daydream <= 0 && this.thinkTimer <= 0) {
      const base = world.config.bots.thinkInterval;
      this.thinkTimer = base * (1.6 - this.personality.skill) * world.rng.range(0.8, 1.2);
      this.think(world, p);
    }
    const drift = this.daydream > 0 ? DAYDREAM_INPUT : 1;
    p.command.moveX = this.moveX * drift;
    p.command.moveY = this.moveY * drift;
    p.command.boost = this.boost && this.daydream <= 0 && p.mass > world.config.mass.min + 2;
  }

  private think(world: World, p: Player): void {
    const cfg = world.config;
    const rng = world.rng;
    const ratio = cfg.absorption.ratio;
    const pers = this.personality;
    const style = this.style;
    const sight = Math.max(650, cfg.camera.baseHalfHeight * Math.pow(p.mass / cfg.mass.initial, cfg.camera.massExponent) * 1.8) * style.sight;

    // --- Threats and prey among the players.
    let fleeX = 0;
    let fleeY = 0;
    let danger = 0;
    let threatEdge = Infinity;
    let threatDirX = 0;
    let threatDirY = 0;
    const threats: Player[] = [];
    const nearby = nearbyScratch;
    nearby.length = 0;
    let prey: Player | null = null;
    let preyScore = 0;
    // Scavengers wait at the edge of a big player's range (best of all a burning one).
    let shadow: Player | null = null;
    let shadowScore = 0;
    let shadowKeep = 0;

    for (const o of world.players) {
      if (o === p) continue;
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      if (d > sight + o.gravityRange) continue;
      nearby.push(o);
      // A shattered player cannot absorb players until its pieces are back.
      if (o.mass >= p.mass * ratio && o.regroupTimer < 1) {
        const reach = (o.gravityRange * (0.75 + 0.35 * pers.caution) + o.radius + 60) * style.awareness;
        threats.push(o);
        if (d < reach) {
          let w = 1 - d / reach;
          w = w * w * (1 + pers.caution) * Math.pow(Math.min(20, o.mass / p.mass), 0.3);
          fleeX -= (dx / d) * w;
          fleeY -= (dy / d) * w;
          if (w > danger) danger = w;
          const edge = d - o.radius - p.radius;
          if (edge < threatEdge) {
            threatEdge = edge;
            threatDirX = dx / d;
            threatDirY = dy / d;
          }
        }
        if (style.scavenge > 0 && d < sight) {
          const score = ((o.burning ? 3 : 1) * Math.sqrt(o.mass)) / (d + 300);
          if (score > shadowScore) {
            shadowScore = score;
            shadow = o;
            shadowKeep = reach + 60;
          }
        }
      } else if (p.mass >= o.mass * ratio && !o.absorbProtected && p.regroupTimer <= 0 && d < sight) {
        // A shattered player is a weak, easy target.
        let score = (o.mass / (d + 150)) * (0.4 + pers.aggression) * (o.regroupTimer > 0 ? 1.8 : 1);
        if (o.id === this.preyId) score *= 1 + style.focus;
        if (o.burning) score *= 1 + style.scavenge * 0.5;
        if (score > preyScore) {
          preyScore = score;
          prey = o;
        }
      }
    }

    // Fireballs of other players: keep out of the reach of the blast. A
    // trapped bot cannot get out, and nothing saves it.
    let trapped = false;
    for (const b of world.fireballs) {
      if (b.owner === p) continue;
      if (b.trapped.includes(p)) {
        trapped = true;
        continue;
      }
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const zone = b.reach * (0.6 + 0.4 * style.awareness) + p.radius;
      if (d >= zone) continue;
      const w = (1 - d / zone) * (1 + pers.caution) * FIREBALL_FEAR;
      fleeX -= (dx / d) * w;
      fleeY -= (dy / d) * w;
      if (w > danger) danger = w;
    }

    // Stone mode: nobody can absorb it, so it does not flee; it rams the best
    // target instead (the hit breaks bodies it cannot absorb).
    const stone = p.stoneTimer > 0.6;
    let smash: Player | null = null;
    if (stone) {
      danger = 0;
      let best = 0;
      for (const o of nearby) {
        if (o.stoneTimer > 0 || o.regroupTimer > 0 || o.hitProtection > 0) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (d > sight) continue;
        const score = Math.sqrt(o.mass) / (d + 150);
        if (score > best) {
          best = score;
          smash = o;
        }
      }
    }

    // Fire: a bigger player that a blaze would set on fire, and a blazing
    // player that comes at this bot. A flame ring also breaks a player that
    // burns or cannot burn yet, so a ring maker takes those too.
    const fire = cfg.fire;
    const ringMaker = style.ringMaker && fire.ring.enabled;
    const shield = cfg.repulsion.shield;
    let burn: Player | null = null;
    let burnThreat: Player | null = null;
    if (fire.enabled) {
      let best = 0;
      let threatGap = Infinity;
      for (const o of nearby) {
        const dx = o.x - p.x;
        const dy = o.y - p.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const gap = d - o.radius - p.radius;
        if (o.blazing && !p.blazing && p.burnTimer <= 0 && p.burnImmune <= 0 && o.mass * ratio > p.mass && gap < threatGap) {
          threatGap = gap;
          if (gap < 140 + 120 * pers.caution) burnThreat = o;
        }
        if (!burnable(o, ringMaker, shield)) continue;
        if (p.mass >= o.mass * ratio) continue;
        // The bigger the target, the better (the heaviest most of all).
        const score = Math.sqrt(o.mass / p.mass) / (d + 200);
        if (score > best) {
          best = score;
          burn = o;
        }
      }
      if (this.charge > 0 && burn?.id !== this.chargeId) {
        const kept = nearby.find((o) => o.id === this.chargeId);
        if (kept && burnable(kept, ringMaker, shield)) burn = kept;
        else this.charge = 0;
      }
    }
    // Boost lights every bot after fire.boostIgniteTime s; without it, only a fast enough bot catches fire.
    const canIgnite =
      fire.enabled &&
      (fire.boostIgniteTime > 0 || playerMaxSpeed(p.mass, cfg) * cfg.boost.speedMultiplier >= fire.igniteSpeed * 1.03) &&
      p.mass > cfg.mass.min + 15;

    // Absorbing a player shatters the absorber for a while. Skip the meal if
    // somebody nearby could then absorb the smaller core.
    if (prey && cfg.shatter.enabled && !stone) {
      const closing = Math.max(150, Math.hypot(prey.vx - p.vx, prey.vy - p.vy));
      const core = (p.mass + prey.mass) * (1 - shatterFraction(p.mass, prey.mass, closing, cfg));
      for (const o of nearby) {
        if (o === prey || o.mass < core * ratio) continue;
        const d = Math.hypot(o.x - p.x, o.y - p.y);
        if (d < o.gravityRange + 250 && rng.next() > pers.aggression * 0.5) {
          prey = null;
          break;
        }
      }
    }

    // --- Food (shatter pieces of other players included).
    let foodX = 0;
    let foodY = 0;
    let foodScore = 0;
    const foodRadius = Math.min(sight * 0.7, 750);
    const ids = scratch;
    const count = world.hash.query(p.x, p.y, foodRadius, ids);
    const step = count > 400 ? Math.ceil(count / 400) : 1;
    for (let k = 0; k < count; k += step) {
      const e = world.entities[ids[k]];
      if (!e || e.kind === Kind.Player) continue;
      if (e.ownerId === p.id && e.ownerImmune > 0) continue;
      if (!heavyEnoughFor(p, e, cfg)) continue;
      let value = Math.pow(e.mass, 0.85);
      // The leftovers of other players: boost drops, embers, pieces.
      if (e.ownerId >= 0 && e.ownerId !== p.id) value *= 1 + style.scavenge;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > foodRadius) continue;
      if (isNearThreat(e.x, e.y, threats, pers.caution)) continue;
      if (!trapped && inBlast(world, p, e.x, e.y)) continue;
      const score = value / (d + 40);
      if (score > foodScore) {
        foodScore = score;
        foodX = e.x;
        foodY = e.y;
      }
    }

    // --- Stone items: worth a detour, unless a threat is close to them.
    if (p.stoneTimer < 2) {
      for (const item of world.stoneItems) {
        if (!item.active) continue;
        const d = Math.hypot(item.x - p.x, item.y - p.y);
        if (d > foodRadius * 1.4) continue;
        if (isNearThreat(item.x, item.y, threats, pers.caution)) continue;
        const score = STONE_ITEM_VALUE / (d + 40);
        if (score > foodScore) {
          foodScore = score;
          foodX = item.x;
          foodY = item.y;
        }
      }
    }

    // --- Decide.
    let dirX = 0;
    let dirY = 0;
    let boost = false;
    let chase = -1;
    const ready = (cd: number): boolean => cd <= 0 && rng.next() < (0.35 + pers.skill * 0.6) * style.pushUse;

    // Attack with fire: when blazing, or during a run-up that is hot enough
    // for the distance left (too close and still cold: give up and run).
    let attack = false;
    // A picky fire user attacks only where a flame ring can pay.
    const worth = burn !== null && (!style.pickyFire || (ringMaker && p.ringCooldown <= 0 && Math.hypot(burn.vx, burn.vy) < ORBIT_MAX_TARGET_SPEED));
    if (burn && worth && pers.aggression > 0.3) {
      if (p.blazing) attack = true;
      else if (this.charge > 0) {
        const gap = Math.hypot(burn.x - p.x, burn.y - p.y) - burn.radius - p.radius;
        if (gap < 120 && p.heat < 0.7) this.charge = 0;
        else attack = true;
      }
    }

    const ring =
      burn && attack && ringMaker && p.ringCooldown <= 0 && Math.hypot(burn.vx, burn.vy) < ORBIT_MAX_TARGET_SPEED ? burn : null;
    if (ring) planRing(p, ring, -1, cfg.boost.dragMultiplier, plan);
    if (ring && p.blazing && Math.hypot(plan.x - p.x, plan.y - p.y) < plan.radius + ORBIT_ENTRY) {
      // Blazing next to a big player: fly a flame ring around it.
      this.orbitId = ring.id;
      this.orbitEnd = world.time + plan.lead;
      this.orbitSign = ringSide(p, plan.x, plan.y);
      this.charge = 0;
      this.preyId = -1;
      this.orbit(world, p);
      return;
    } else if (ring) {
      // On the way to a flame ring: aim past the side of the circle, so the
      // bot comes in along it and does not curl up next to the target.
      const side = ringSide(p, plan.x, plan.y);
      const d = Math.hypot(plan.x - p.x, plan.y - p.y) || 1;
      const ux = (plan.x - p.x) / d;
      const uy = (plan.y - p.y) / d;
      dirX = plan.x + side * plan.radius * uy - p.x;
      dirY = plan.y - side * plan.radius * ux - p.y;
      boost = p.mass > cfg.mass.min + 4;
    } else if (burn && attack) {
      // Blazing (or running up to it): ram the target to set it on fire, and
      // keep the speed up so the flame stays.
      const lead = 0.15 + 0.2 * pers.skill;
      dirX = burn.x + burn.vx * lead - p.x;
      dirY = burn.y + burn.vy * lead - p.y;
      boost = p.mass > cfg.mass.min + 4;
    } else if (burnThreat && ready(p.repulseCooldown)) {
      // A blazing player comes at this bot: push it away.
      p.command.repulse = true;
      dirX = p.x - burnThreat.x;
      dirY = p.y - burnThreat.y;
    } else if (p.blazing && danger > 0.12) {
      // Nobody can absorb it now; it keeps the speed, so the flame stays.
      dirX = fleeX;
      dirY = fleeY;
      boost = p.mass > cfg.mass.min + 4;
    } else if (danger > 0.12) {
      dirX = fleeX;
      dirY = fleeY;
      const pull = p.gx * threatDirX + p.gy * threatDirY;
      const trapped = pull > p.thrustAccel * 0.6;
      boost = (danger > 0.45 || trapped) && p.mass > cfg.mass.min + 12 && (style.boostUse >= 1 || rng.next() < 0.5 + 0.5 * style.boostUse);
      if (threatEdge < 60 + 60 * pers.caution && ready(p.repulseCooldown)) p.command.repulse = true;
      if (trapped && threatEdge < 40 + p.radius && p.repulseCooldown > 0 && rng.next() < pers.aggression * 0.35) {
        // No way out: ram the predator at full speed, so it shatters as much as possible.
        dirX = threatDirX;
        dirY = threatDirY;
        boost = p.mass > cfg.mass.min + 2;
      }
    } else if (smash) {
      const lead = 0.2 + 0.2 * pers.skill;
      dirX = smash.x + smash.vx * lead - p.x;
      dirY = smash.y + smash.vy * lead - p.y;
      const d = Math.sqrt(dirX * dirX + dirY * dirY);
      boost = d < 520 && p.mass > cfg.mass.min + 20 && rng.next() < 0.4 + pers.aggression * 0.6;
    } else if (
      burn &&
      canIgnite &&
      calmExcept(p, burn, threats) &&
      p.mass > 150 &&
      Math.hypot(burn.x - p.x, burn.y - p.y) - burn.radius > 480 &&
      Math.hypot(burn.x - p.x, burn.y - p.y) - burn.radius < 1300 &&
      (!style.pickyFire || (ringMaker && burn.mass > p.mass * PICKY_FIRE_RATIO && Math.hypot(burn.vx, burn.vy) < ORBIT_MAX_TARGET_SPEED)) &&
      rng.next() < pers.aggression * 0.04 * style.fireLust
    ) {
      // Start a run-up: boost at the target from far enough to catch fire on the way.
      this.charge = 3;
      this.chargeId = burn.id;
      dirX = burn.x - p.x;
      dirY = burn.y - p.y;
      boost = true;
    } else if (
      burn &&
      canIgnite &&
      style.fireLust >= STALKER_FIRE_LUST &&
      p.mass > 150 &&
      calmExcept(p, burn, threats) &&
      Math.hypot(burn.x - p.x, burn.y - p.y) - burn.radius > STALK_GAP
    ) {
      // A fire lover goes after the big ones: it closes in to run-up range.
      dirX = burn.x - p.x;
      dirY = burn.y - p.y;
    } else if (prey && preyScore * 1.2 * style.appetite > foodScore) {
      const lead = 0.25 + 0.25 * pers.skill;
      const tx = prey.x + prey.vx * lead;
      const ty = prey.y + prey.vy * lead;
      dirX = tx - p.x;
      dirY = ty - p.y;
      chase = prey.id;
      const d = Math.sqrt(dirX * dirX + dirY * dirY);
      const away = (prey.vx * dirX + prey.vy * dirY) / (d || 1);
      boost =
        d < 420 * Math.max(1, style.boostUse) &&
        p.mass > 250 + 200 * (1 - pers.aggression) &&
        away > 60 &&
        rng.next() < pers.aggression * style.boostUse;
    } else if (shadow && foodScore < SHADOW_FOOD_SCORE * style.scavenge) {
      // Little food here: wait just outside the big player's range for its leftovers.
      const dx = shadow.x - p.x;
      const dy = shadow.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const k = Math.max(-1, Math.min(1, (d - shadowKeep) / 150));
      dirX = (dx / d) * k - (dy / d) * 0.4;
      dirY = (dy / d) * k + (dx / d) * 0.4;
    } else if (foodScore > 0 && !(style.wander > 0 && rng.next() < style.wander)) {
      dirX = foodX - p.x;
      dirY = foodY - p.y;
    } else {
      this.wanderAngle += rng.range(-0.6, 0.6);
      dirX = Math.cos(this.wanderAngle);
      dirY = Math.sin(this.wanderAngle);
    }
    this.preyId = chase;

    // Keep away from the walls.
    const margin = 300;
    const w = cfg.world.width;
    const h = cfg.world.height;
    const len0 = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
    dirX /= len0;
    dirY /= len0;
    if (p.x < margin) dirX += (margin - p.x) / margin;
    if (p.x > w - margin) dirX -= (p.x - (w - margin)) / margin;
    if (p.y < margin) dirY += (margin - p.y) / margin;
    if (p.y > h - margin) dirY -= (p.y - (h - margin)) / margin;

    // Steer against the sideways pull of all gravity sources together.
    const thrust = Math.max(1, p.thrustAccel);
    dirX -= (p.gx / thrust) * 0.5;
    dirY -= (p.gy / thrust) * 0.5;

    // Aim noise.
    const noise = (1 - pers.skill) * 0.5;
    const len = Math.sqrt(dirX * dirX + dirY * dirY) || 1;
    const angle = Math.atan2(dirY, dirX) + rng.range(-noise, noise);
    this.moveX = Math.cos(angle) * Math.min(1, len * 4);
    this.moveY = Math.sin(angle) * Math.min(1, len * 4);
    this.boost = boost;

    // A calm moment: some players stop paying attention for a while.
    if (style.daydream > 0 && danger < 0.05 && !boost && chase < 0 && rng.next() < style.daydream) {
      this.daydream = rng.range(0.6, 1.6);
    }
  }

  /**
   * Flies the flame ring, every tick. The circle goes around the place where
   * the target will be when the lap ends, so the loop closes around it even
   * when it moves. The bot steers to the velocity that holds the circle, at
   * a speed that still lets it turn. Returns false when the flight is over:
   * the ring closed, the flame went out, the target is gone or the time is up.
   */
  private orbit(world: World, p: Player): boolean {
    const t = world.getPlayer(this.orbitId);
    const left = this.orbitEnd - world.time;
    if (!t || !t.alive || t.blazing || !p.blazing || p.ringCooldown > 0 || left < -ORBIT_EXTRA_TIME) {
      this.orbitId = -1;
      this.thinkTimer = 0;
      return false;
    }
    planRing(p, t, Math.max(0, left), world.config.boost.dragMultiplier, plan);
    const dx = plan.x - p.x;
    const dy = plan.y - p.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1;
    const ux = dx / d;
    const uy = dy / d;
    // Around the center, plus a pull back to the circle.
    const pull = Math.max(-1, Math.min(1, (d - plan.radius) / plan.radius)) * plan.speed;
    const vx = -uy * this.orbitSign * plan.speed + ux * pull;
    const vy = ux * this.orbitSign * plan.speed + uy * pull;
    // Steer to that velocity, at full boost: the turn needs all the thrust.
    const ex = vx - p.vx;
    const ey = vy - p.vy;
    const err = Math.sqrt(ex * ex + ey * ey) || 1;
    this.moveX = ex / err;
    this.moveY = ey / err;
    this.boost = p.mass > world.config.mass.min + 4;
    return true;
  }
}

const scratch: number[] = [];
const nearbyScratch: Player[] = [];
/** How hard a bot flees the blast of a fireball, against the danger of a predator. */
const FIREBALL_FEAR = 1.3;
/** A stone item counts like food of this value (food value = mass^0.85). */
const STONE_ITEM_VALUE = 60;
/** Input strength while a bot daydreams. */
const DAYDREAM_INPUT = 0.3;
/** A scavenger waits at a fight when its best food scores less than this times its `scavenge`. */
const SHADOW_FOOD_SCORE = 0.02;
/** A bot with at least this `fireLust` goes after its fire target when it is farther than STALK_GAP. */
const STALKER_FIRE_LUST = 3;
const STALK_GAP = 900;
/** Gap between the bodies while a ring maker circles its target. */
const ORBIT_GAP = 80;
/** A picky fire user runs up only at a target at least this many times its own mass. */
const PICKY_FIRE_RATIO = 2;
/** A ring maker starts to circle when it is this close to the circle. */
const ORBIT_ENTRY = 160;
/** Share of the fastest speed that still holds the circle (a margin for the target's moves). */
const ORBIT_SPEED_SHARE = 0.9;

/** Seconds a ring flight may go on past the planned end before the bot gives up. */
const ORBIT_EXTRA_TIME = 1;
/** A target faster than this runs out of any flame ring: a ring maker rams it instead. */
const ORBIT_MAX_TARGET_SPEED = 330;

interface RingPlan {
  /** Center and radius of the circle, the speed along it, and the seconds until the lap ends. */
  x: number;
  y: number;
  radius: number;
  speed: number;
  lead: number;
}
const plan: RingPlan = { x: 0, y: 0, radius: 0, speed: 0, lead: 0 };

/**
 * The flame ring of `p` around `t`. Its center is where `t` will be when the
 * lap ends, `lead` s from now (-1: the way to the circle plus one lap). The
 * target crosses into the circle while the bot flies it.
 */
function planRing(p: Player, t: Player, lead: number, boostDrag: number, out: RingPlan): void {
  out.radius = t.radius + p.radius + ORBIT_GAP;
  out.speed = Math.max(1, orbitSpeed(out.radius, p.boostThrustAccel, p.drag * boostDrag));
  const lap = (2 * Math.PI * out.radius) / out.speed;
  const auto = lead < 0;
  if (auto) lead = lap;
  for (let k = 0; ; k++) {
    out.x = t.x + t.vx * lead;
    out.y = t.y + t.vy * lead;
    if (!auto || k === 2) break;
    // The way to the circle moves the center on: a few rounds find both.
    lead = lap + Math.max(0, Math.hypot(out.x - p.x, out.y - p.y) - out.radius) / out.speed;
  }
  out.lead = lead;
}

/** Turn direction (1: counterclockwise, -1: clockwise) that goes on with the way `p` moves around (x, y). */
function ringSide(p: Player, x: number, y: number): number {
  return (x - p.x) * p.vy - (y - p.y) * p.vx >= 0 ? 1 : -1;
}

/**
 * Speed at which a body with thrust `accel` and drag `drag` can still fly a
 * circle of `radius`: the thrust covers both the drag (drag * v) and the turn
 * (v^2 / radius).
 */
function orbitSpeed(radius: number, accel: number, drag: number): number {
  const rd = radius * radius * drag * drag;
  const v2 = (-rd + Math.sqrt(rd * rd + 4 * radius * radius * accel * accel)) / 2;
  return Math.sqrt(Math.max(0, v2)) * ORBIT_SPEED_SHARE;
}

/**
 * True when a fire attack can still hurt `o`: a blazing touch sets it on
 * fire, or (for a ring maker) a flame ring around it breaks it, which also
 * works on a player that burns or cannot burn yet, if it is slow enough.
 */
function burnable(o: Player, ringMaker: boolean, shield: boolean): boolean {
  if (o.blazing || o.spawnProtection > 0 || (shield && o.repulseProtection > 0)) return false;
  if (o.burnTimer <= 0 && o.burnImmune <= 0) return true;
  return ringMaker && Math.hypot(o.vx, o.vy) < ORBIT_MAX_TARGET_SPEED;
}

/** True when (x, y) is in the blast of a fireball of another player (food there is not worth it; nothing protects from the blast). */
function inBlast(world: World, p: Player, x: number, y: number): boolean {
  for (const b of world.fireballs) {
    if (b.owner === p) continue;
    const r = b.reach * 0.8;
    if ((b.x - x) ** 2 + (b.y - y) ** 2 < r * r) return true;
  }
  return false;
}

/** True when no threat but `target` has this player in its gravity range. */
function calmExcept(p: Player, target: Player, threats: Player[]): boolean {
  for (const t of threats) {
    if (t === target) continue;
    const r = t.gravityRange + t.radius + 80;
    if ((t.x - p.x) ** 2 + (t.y - p.y) ** 2 < r * r) return false;
  }
  return true;
}

function isNearThreat(x: number, y: number, threats: Player[], caution: number): boolean {
  for (const t of threats) {
    const dx = t.x - x;
    const dy = t.y - y;
    const r = t.gravityRange * (0.45 + 0.3 * caution) + t.radius;
    if (dx * dx + dy * dy < r * r) return true;
  }
  return false;
}

/** Creates the bots, runs them every frame and respawns them after they die. */
export class BotManager {
  readonly brains: BotBrain[] = [];
  private readonly world: World;

  constructor(world: World) {
    this.world = world;
    world.killListeners.push((victim) => {
      if (!victim.isBot) return;
      const brain = this.brains.find((b) => b.playerId === victim.id);
      if (!brain) return;
      if (brain.matchId === world.matchId) brain.matchPoints = victim.banked + liveScore(victim, world.time, world.config.score);
      brain.playerId = -1;
      brain.respawnIn = world.rng.range(world.config.bots.respawnDelayMin, world.config.bots.respawnDelayMax);
    });
  }

  /**
   * Wanted number of bots, from the last setTarget() (-1: none). The server
   * lowers it when humans join and raises it when they leave. The solo game
   * does not set it: its bots come from spawnBots() and stay.
   */
  target = -1;

  /**
   * Sets the wanted number of bots and applies it now. New bots spawn. Extra
   * bots leave the arena: first the dead bots that wait for a respawn, then
   * the live bots at the bottom of the ranking.
   */
  setTarget(count: number): void {
    this.target = Math.max(0, Math.round(count));
    if (this.brains.length < this.target) this.spawnBots(this.target - this.brains.length);
    else if (this.brains.length > this.target) this.removeBots(this.brains.length - this.target);
  }

  /**
   * Removes `count` bots: the dead ones first, then the live ones with the
   * fewest match points (the same points as the leaderboard: the earlier
   * lives plus this life so far). On equal points, the lighter bot goes.
   * A live bot's body leaves at once (World.removePlayer); during a step it
   * is marked dead and leaves at the flush at the end of the step.
   */
  private removeBots(count: number): void {
    const world = this.world;
    const scoreCfg = world.config.score;
    const ranked = this.brains.map((brain) => {
      const p = brain.playerId >= 0 ? world.getPlayer(brain.playerId) : undefined;
      if (p && p.alive) return { brain, p, live: 1, points: p.banked + liveScore(p, world.time, scoreCfg), mass: p.mass };
      const points = brain.matchId === world.matchId ? brain.matchPoints : 0;
      return { brain, p: undefined, live: 0, points, mass: 0 };
    });
    ranked.sort((a, b) => a.live - b.live || a.points - b.points || a.mass - b.mass);
    const leaving = new Set<BotBrain>();
    for (const r of ranked.slice(0, count)) {
      if (r.p) world.removePlayer(r.p);
      r.brain.playerId = -1;
      leaving.add(r.brain);
    }
    for (let i = this.brains.length - 1; i >= 0; i--) if (leaving.has(this.brains[i])) this.brains.splice(i, 1);
  }

  spawnBots(count: number): void {
    const rng = this.world.rng;
    const used = new Set(this.brains.map((b) => b.name));
    const counts: Partial<Record<BotStyleId, number>> = {};
    for (const b of this.brains) counts[b.style.id] = (counts[b.style.id] ?? 0) + 1;
    for (let added = 0; added < count; added++) {
      const style = BOT_STYLES[pickStyle(this.world.config.bots.styles, counts)];
      counts[style.id] = (counts[style.id] ?? 0) + 1;
      const name = freeName(style.names, used, rng.int(0, style.names.length));
      used.add(name);
      const range = (r: readonly [number, number]): number => rng.range(r[0], r[1]);
      const brain = new BotBrain(
        name,
        style,
        { aggression: range(style.aggression), caution: range(style.caution), skill: range(style.skill) },
        rng.angle(),
      );
      this.brains.push(brain);
      this.spawn(brain);
    }
  }

  /** A new life for `brain`: it keeps the points of its earlier lives in this match. */
  private spawn(brain: BotBrain): void {
    const world = this.world;
    if (brain.matchId !== world.matchId) {
      brain.matchId = world.matchId;
      brain.matchPoints = 0;
    }
    const p = world.spawnPlayer(brain.name, true);
    p.banked = brain.matchPoints;
    brain.playerId = p.id;
  }

  /** Call once per simulation tick, before world.step(). */
  update(dt: number): void {
    const world = this.world;
    for (const brain of this.brains) {
      if (brain.playerId < 0) {
        brain.respawnIn -= dt;
        if (brain.respawnIn <= 0) this.spawn(brain);
        continue;
      }
      const p = world.getPlayer(brain.playerId);
      if (!p) {
        brain.playerId = -1;
        brain.respawnIn = world.config.bots.respawnDelayMin;
        continue;
      }
      brain.update(world, p, dt);
    }
  }
}

/**
 * A name from `names` that no bot has, starting at index `start`. When all
 * are taken it adds a number, as people do ("Wolf 2").
 */
function freeName(names: readonly string[], used: ReadonlySet<string>, start: number): string {
  for (let round = 1; ; round++) {
    for (let k = 0; k < names.length; k++) {
      const base = names[(start + k) % names.length];
      const name = round === 1 ? base : `${base} ${round}`;
      if (!used.has(name)) return name;
    }
  }
}
