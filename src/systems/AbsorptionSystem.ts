import type { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import { FRAGMENT_TYPE, type Neutral } from '../entities/Particle';
import type { Player } from '../entities/Player';
import { canAbsorb, heavyEnoughFor } from '../physics/CollisionSystem';
import { refreshPlayerDerived } from './CompressionSystem';
import { shatterFraction, shatterPlayer } from './ShatterSystem';

interface AbsorbEvent {
  absorber: Player;
  prey: Entity;
}

interface Impact {
  fraction: number;
  dirX: number;
  dirY: number;
  speed: number;
}

const neighbors: number[] = [];
const pending: AbsorbEvent[] = [];

/**
 * Absorption of a player depends on mass only (absorber >= prey * ratio),
 * never on the visual radius. Neutral objects of any size are food
 * (`absorption.neutralRatio`), but the shatter pieces of another player need
 * the player ratio. All absorptions of a tick are detected first and applied
 * together, so the result does not depend on entity order:
 *  - the heaviest absorbers are resolved first,
 *  - an absorber that is itself absorbed in this tick absorbs nothing,
 *  - a prey can be absorbed only once.
 * Mass is always transferred exactly, so the total mass does not change.
 *
 * A player that catches a player bites (`absorption.biteShare`): it takes a
 * share of the prey, which lives on, flies away and is safe for a while. Only
 * a prey that would drop below the minimum mass is absorbed whole.
 *
 * A player that absorbs a player takes the impact and can shatter
 * (ShatterSystem), unless it is stone (StoneSystem). A player rejoins its own shatter pieces on contact,
 * whatever their mass.
 */
export function updateAbsorption(world: World): void {
  const cfg = world.config;
  const ratio = cfg.absorption.ratio;
  const neutralFactor = cfg.absorption.neutralContactFactor;
  const playerFactor = cfg.absorption.playerOverlapFactor;
  const rejoinDelay = cfg.shatter.rejoinDelay;
  const entities = world.entities;
  const players = world.players;
  pending.length = 0;

  for (let i = 0; i < players.length; i++) {
    const a = players[i];

    // Neutral bodies.
    const count = world.hash.query(a.x, a.y, a.radius + 70, neighbors);
    for (let k = 0; k < count; k++) {
      const e = entities[neighbors[k]];
      if (e.kind === Kind.Player) continue;
      const dx = e.x - a.x;
      const dy = e.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (e.ownerId === a.id) {
        const n = e as Neutral;
        if (n.typeIndex === FRAGMENT_TYPE) {
          // Own shatter piece: it rejoins on contact after a short delay.
          if (world.time - n.bornAt < rejoinDelay) continue;
          const reach = a.radius + e.radius;
          if (d2 < reach * reach) pending.push({ absorber: a, prey: e });
          continue;
        }
        if (e.ownerImmune > 0) continue;
      }
      if (!heavyEnoughFor(a, e, cfg)) continue;
      const reach = a.radius + e.radius * neutralFactor;
      if (d2 < reach * reach) pending.push({ absorber: a, prey: e });
    }

    // Other players. A blazing player crashes them instead (FireSystem).
    for (let j = 0; j < players.length; j++) {
      if (i === j || a.blazing) continue;
      const b = players[j];
      if (!canAbsorb(a, b, ratio)) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const reach = Math.max(a.radius, b.radius) - Math.min(a.radius, b.radius) * playerFactor;
      if (reach > 0 && dx * dx + dy * dy < reach * reach) pending.push({ absorber: a, prey: b });
    }
  }

  if (pending.length === 0) return;
  pending.sort((p, q) => q.absorber.mass - p.absorber.mass || p.absorber.id - q.absorber.id);

  // Mass gains are applied after all events, so every decision uses the
  // masses from the start of this phase.
  const gains = new Map<Player, { mass: number; px: number; py: number }>();
  let impacts: Map<Player, Impact> | null = null;
  for (const { absorber, prey } of pending) {
    if (!absorber.alive || !prey.alive) continue;
    let gain = gains.get(absorber);
    if (!gain) {
      gain = { mass: 0, px: 0, py: 0 };
      gains.set(absorber, gain);
    }

    if (prey.kind === Kind.Player && cfg.absorption.biteShare > 0) {
      const t = prey as Player;
      // Bitten already in this tick.
      if (t.hitProtection > 0) continue;
      const bitten = t.mass * cfg.absorption.biteShare;
      if (t.mass - bitten >= cfg.mass.min) {
        bite(world, absorber, t, bitten, gain);
        continue;
      }
    }

    prey.alive = false;
    world.removeEntity(prey);
    gain.mass += prey.mass;
    gain.px += prey.vx * prey.mass;
    gain.py += prey.vy * prey.mass;

    world.events.push({
      type: 'absorb',
      absorberId: absorber.id,
      preyId: prey.id,
      preyKind: prey.kind,
      mass: prey.mass,
      x: prey.x,
      y: prey.y,
      preyRadius: prey.radius,
      preyColor: prey.color,
    });

    if (prey.kind === Kind.Player) {
      // The impact: closing speed and masses before the merge.
      const rvx = prey.vx - absorber.vx;
      const rvy = prey.vy - absorber.vy;
      const speed = Math.sqrt(rvx * rvx + rvy * rvy);
      impacts ??= new Map();
      let impact = impacts.get(absorber);
      if (!impact) {
        impact = { fraction: 0, dirX: 0, dirY: 0, speed: 0 };
        impacts.set(absorber, impact);
      }
      impact.fraction += shatterFraction(absorber.mass, prey.mass, speed, cfg);
      impact.dirX += rvx * prey.mass;
      impact.dirY += rvy * prey.mass;
      if (speed > impact.speed) impact.speed = speed;
      world.onPlayerKilled(prey as Player, absorber, 'absorbed');
    }
  }

  for (const [p, gain] of gains) {
    if (!p.alive) {
      // The absorber was eaten after it ate: should not happen because of the
      // ordering, but keep the mass in the arena if it does.
      world.arenaMassPool += gain.mass;
      continue;
    }
    // Conservation of momentum.
    const total = p.mass + gain.mass;
    p.vx = (p.vx * p.mass + gain.px) / total;
    p.vy = (p.vy * p.mass + gain.py) / total;
    p.mass = total;
  }

  if (impacts) {
    for (const [p, impact] of impacts) {
      // A stone is hard: it does not break when it absorbs.
      if (p.alive && p.stoneTimer <= 0) shatterPlayer(world, p, impact.fraction, impact.dirX, impact.dirY, impact.speed);
    }
  }
}

/** `a` bites `bitten` off player `t`: the mass goes to `a` (in `gain`), `t` flies away and is safe for a while. */
function bite(world: World, a: Player, t: Player, bitten: number, gain: { mass: number; px: number; py: number }): void {
  const cfg = world.config.absorption;
  let dx = t.x - a.x;
  let dy = t.y - a.y;
  let d = Math.sqrt(dx * dx + dy * dy);
  if (d < 1e-6) {
    dx = t.vx - a.vx || 1;
    dy = t.vy - a.vy;
    d = Math.sqrt(dx * dx + dy * dy);
  }
  const nx = dx / d;
  const ny = dy / d;
  gain.mass += bitten;
  gain.px += t.vx * bitten;
  gain.py += t.vy * bitten;
  t.mass -= bitten;
  refreshPlayerDerived(world, t);
  // Thrown away from the biter, faster than the normal top speed for a moment and without heat from it.
  t.vx = a.vx + nx * cfg.biteThrow;
  t.vy = a.vy + ny * cfg.biteThrow;
  t.pushedTimer = Math.max(t.pushedTimer, world.config.repulsion.pushNoHeatTime);
  t.pushedMaxSpeed = Math.max(t.pushedMaxSpeed, cfg.biteThrow + Math.sqrt(a.vx * a.vx + a.vy * a.vy));
  t.hitProtection = Math.max(t.hitProtection, cfg.biteProtection);
  world.events.push({ type: 'bite', playerId: a.id, targetId: t.id, x: a.x + nx * a.radius, y: a.y + ny * a.radius, nx, ny, mass: bitten, color: t.color });
}
