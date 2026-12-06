import type { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { canAbsorb } from '../physics/CollisionSystem';

interface AbsorbEvent {
  absorber: Player;
  prey: Entity;
}

const neighbors: number[] = [];
const pending: AbsorbEvent[] = [];

/**
 * Absorption depends on mass only (absorber >= prey * ratio), never on the
 * visual radius. All absorptions of a tick are detected first and applied
 * together, so the result does not depend on entity order:
 *  - the heaviest absorbers are resolved first,
 *  - an absorber that is itself absorbed in this tick absorbs nothing,
 *  - a prey can be absorbed only once.
 * Mass is always transferred exactly, so the total mass does not change.
 */
export function updateAbsorption(world: World): void {
  const cfg = world.config;
  const ratio = cfg.absorption.ratio;
  const neutralFactor = cfg.absorption.neutralContactFactor;
  const playerFactor = cfg.absorption.playerOverlapFactor;
  const entities = world.entities;
  const players = world.players;
  pending.length = 0;

  for (let i = 0; i < players.length; i++) {
    const a = players[i];

    // Neutral bodies and power-ups.
    const count = world.hash.query(a.x, a.y, a.radius + 70, neighbors);
    for (let k = 0; k < count; k++) {
      const e = entities[neighbors[k]];
      if (e.kind === Kind.Player) continue;
      const dx = e.x - a.x;
      const dy = e.y - a.y;
      const d2 = dx * dx + dy * dy;
      if (e.kind === Kind.PowerUp) {
        const reach = a.radius + e.radius;
        if (d2 < reach * reach && a.magnets < cfg.magnet.maxInventory) {
          pending.push({ absorber: a, prey: e });
        }
        continue;
      }
      if (e.ownerId === a.id && e.ownerImmune > 0) continue;
      if (a.mass < e.mass * ratio) continue;
      const reach = a.radius + e.radius * neutralFactor;
      if (d2 < reach * reach) pending.push({ absorber: a, prey: e });
    }

    // Other players.
    for (let j = 0; j < players.length; j++) {
      if (i === j) continue;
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
  for (const { absorber, prey } of pending) {
    if (!absorber.alive || !prey.alive) continue;

    if (prey.kind === Kind.PowerUp) {
      prey.alive = false;
      world.removeEntity(prey);
      absorber.magnets++;
      world.arenaMassPool += prey.mass;
      world.events.push({ type: 'powerUp', playerId: absorber.id, x: prey.x, y: prey.y });
      continue;
    }

    prey.alive = false;
    world.removeEntity(prey);
    let gain = gains.get(absorber);
    if (!gain) {
      gain = { mass: 0, px: 0, py: 0 };
      gains.set(absorber, gain);
    }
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
      world.onPlayerAbsorbed(prey as Player, absorber);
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
}
