import type { World } from '../core/World';
import { Kind } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { heavyEnoughFor } from '../physics/CollisionSystem';
import { playerMaxSpeed } from '../physics/MassModel';
import { shatterFraction } from '../systems/ShatterSystem';

const BOT_NAMES = [
  'Nova', 'Quark', 'Pulsar', 'Nebula', 'Comet', 'Orbit', 'Vortex', 'Ion',
  'Halo', 'Zenith', 'Flux', 'Echo', 'Drift', 'Ember', 'Prism', 'Lumen',
  'Rift', 'Astra', 'Photon', 'Tidal', 'Aurora', 'Cosmo', 'Gravia', 'Meteor',
];

interface Personality {
  /** Likes to chase players and to take risks. */
  aggression: number;
  /** Flees earlier and harder. */
  caution: number;
  /** Lower skill = slower reactions and noisier aim. */
  skill: number;
}

/** One bot: it keeps its name and personality across respawns. */
export class BotBrain {
  readonly name: string;
  readonly personality: Personality;
  playerId = -1;
  respawnIn = 0;
  private thinkTimer = 0;
  private wanderAngle: number;
  private moveX = 0;
  private moveY = 0;
  private boost = false;
  /** Seconds left of a run-up: the bot boosts at a bigger player to catch fire and burn it. */
  private charge = 0;
  private chargeId = -1;

  constructor(name: string, personality: Personality, wanderAngle: number) {
    this.name = name;
    this.personality = personality;
    this.wanderAngle = wanderAngle;
  }

  /** Writes the bot's command for the next tick; re-plans a few times per second. */
  update(world: World, p: Player, dt: number): void {
    this.thinkTimer -= dt;
    if (this.charge > 0) this.charge -= dt;
    if (this.thinkTimer <= 0) {
      const base = world.config.bots.thinkInterval;
      this.thinkTimer = base * (1.6 - this.personality.skill) * world.rng.range(0.8, 1.2);
      this.think(world, p);
    }
    p.command.moveX = this.moveX;
    p.command.moveY = this.moveY;
    p.command.boost = this.boost && p.mass > world.config.mass.min + 2;
  }

  private think(world: World, p: Player): void {
    const cfg = world.config;
    const rng = world.rng;
    const ratio = cfg.absorption.ratio;
    const pers = this.personality;
    const sight = Math.max(650, cfg.camera.baseHalfHeight * Math.pow(p.mass / cfg.mass.initial, cfg.camera.massExponent) * 1.8);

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

    for (const o of world.players) {
      if (o === p) continue;
      const dx = o.x - p.x;
      const dy = o.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      if (d > sight + o.gravityRange) continue;
      nearby.push(o);
      // A shattered player cannot absorb players until its pieces are back.
      if (o.mass >= p.mass * ratio && o.regroupTimer < 1) {
        const reach = o.gravityRange * (0.75 + 0.35 * pers.caution) + o.radius + 60;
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
      } else if (p.mass >= o.mass * ratio && !o.absorbProtected && p.regroupTimer <= 0 && d < sight) {
        // A shattered player is a weak, easy target.
        const score = (o.mass / (d + 150)) * (0.4 + pers.aggression) * (o.regroupTimer > 0 ? 1.8 : 1);
        if (score > preyScore) {
          preyScore = score;
          prey = o;
        }
      }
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
    // player that comes at this bot.
    const fire = cfg.fire;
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
        if (o.blazing || o.burnTimer > 0 || o.burnImmune > 0 || o.spawnProtection > 0) continue;
        if (p.mass >= o.mass * ratio) continue;
        // The bigger the target, the better (the king most of all).
        const score = Math.sqrt(o.mass / p.mass) / (d + 200);
        if (score > best) {
          best = score;
          burn = o;
        }
      }
      if (this.charge > 0 && burn?.id !== this.chargeId) {
        const kept = nearby.find((o) => o.id === this.chargeId);
        if (kept && !kept.burning && kept.burnImmune <= 0) burn = kept;
        else this.charge = 0;
      }
    }
    const canIgnite =
      fire.enabled && playerMaxSpeed(p.mass, cfg) * cfg.boost.speedMultiplier >= fire.igniteSpeed * 1.03 && p.mass > cfg.mass.min + 15;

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
      const value = Math.pow(e.mass, 0.85);
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > foodRadius) continue;
      if (isNearThreat(e.x, e.y, threats, pers.caution)) continue;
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
    const ready = (cd: number): boolean => cd <= 0 && rng.next() < 0.35 + pers.skill * 0.6;

    // Attack with fire: when blazing, or during a run-up that is hot enough
    // for the distance left (too close and still cold: give up and run).
    let attack = false;
    if (burn && pers.aggression > 0.3) {
      if (p.blazing) attack = true;
      else if (this.charge > 0) {
        const gap = Math.hypot(burn.x - p.x, burn.y - p.y) - burn.radius - p.radius;
        if (gap < 120 && p.heat < 0.7) this.charge = 0;
        else attack = true;
      }
    }

    if (burn && attack) {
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
      boost = (danger > 0.45 || trapped) && p.mass > cfg.mass.min + 12;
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
      rng.next() < pers.aggression * 0.04
    ) {
      // Start a run-up: boost at the target from far enough to catch fire on the way.
      this.charge = 3;
      this.chargeId = burn.id;
      dirX = burn.x - p.x;
      dirY = burn.y - p.y;
      boost = true;
    } else if (prey && preyScore * 1.2 > foodScore) {
      const lead = 0.25 + 0.25 * pers.skill;
      const tx = prey.x + prey.vx * lead;
      const ty = prey.y + prey.vy * lead;
      dirX = tx - p.x;
      dirY = ty - p.y;
      const d = Math.sqrt(dirX * dirX + dirY * dirY);
      const away = (prey.vx * dirX + prey.vy * dirY) / (d || 1);
      boost = d < 420 && p.mass > 250 + 200 * (1 - pers.aggression) && away > 60 && rng.next() < pers.aggression;
    } else if (foodScore > 0) {
      dirX = foodX - p.x;
      dirY = foodY - p.y;
    } else {
      this.wanderAngle += rng.range(-0.6, 0.6);
      dirX = Math.cos(this.wanderAngle);
      dirY = Math.sin(this.wanderAngle);
    }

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
  }
}

const scratch: number[] = [];
const nearbyScratch: Player[] = [];
/** A stone item counts like food of this value (food value = mass^0.85). */
const STONE_ITEM_VALUE = 60;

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
      brain.playerId = -1;
      brain.respawnIn = world.rng.range(world.config.bots.respawnDelayMin, world.config.bots.respawnDelayMax);
    });
  }

  /**
   * Wanted number of bots (the server lowers it when humans join). Extra bots
   * leave only when they die: they do not vanish in front of the players.
   */
  target = -1;

  /** Sets the wanted number of bots: new ones spawn now, extra ones retire at their next death. */
  setTarget(count: number): void {
    this.target = Math.max(0, Math.round(count));
    if (this.brains.length < this.target) this.spawnBots(this.target - this.brains.length);
  }

  spawnBots(count: number): void {
    const rng = this.world.rng;
    const used = new Set(this.brains.map((b) => b.name));
    let i = 0;
    for (let added = 0; added < count; added++) {
      // The first name that no bot has (retired bots free their names).
      let name = '';
      do {
        name = BOT_NAMES[i % BOT_NAMES.length] + (i >= BOT_NAMES.length ? ` ${Math.floor(i / BOT_NAMES.length) + 1}` : '');
        i++;
      } while (used.has(name));
      used.add(name);
      const brain = new BotBrain(
        name,
        { aggression: rng.range(0.2, 0.95), caution: rng.range(0.2, 0.9), skill: rng.range(0.35, 0.95) },
        rng.angle(),
      );
      this.brains.push(brain);
      brain.playerId = this.world.spawnPlayer(name, true).id;
    }
  }

  /** Call once per simulation tick, before world.step(). */
  update(dt: number): void {
    const world = this.world;
    if (this.target >= 0 && this.brains.length > this.target) {
      // Dead extra bots retire instead of a respawn.
      for (let i = this.brains.length - 1; i >= 0 && this.brains.length > this.target; i--) {
        if (this.brains[i].playerId < 0) this.brains.splice(i, 1);
      }
    }
    for (const brain of this.brains) {
      if (brain.playerId < 0) {
        brain.respawnIn -= dt;
        if (brain.respawnIn <= 0) brain.playerId = world.spawnPlayer(brain.name, true).id;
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
