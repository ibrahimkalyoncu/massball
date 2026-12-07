import type { World } from '../core/World';
import { Kind, type Entity } from '../entities/Entity';
import type { Player } from '../entities/Player';
import { gravityLevel, gravityMultiplier, gravityRange, predatorPullLimit, predatorPullRatioShare } from './MassModel';

const neighbors: number[] = [];

/** Pre-computes the per-entity values the gravity pass needs (once per tick). */
export function prepareGravity(world: World): void {
  const cfg = world.config;
  const g = cfg.gravity;
  const exponent = g.exponent;
  const soft0 = g.softening * g.softening;
  const entities = world.entities;
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    e.gfx = 0;
    e.gfy = 0;
    e.nfx = 0;
    e.nfy = 0;
    e.massPow = Math.pow(e.mass, exponent);
    const rs = e.radius * g.softeningRadiusFactor;
    e.softening2 = soft0 + rs * rs;
    if (e.kind === Kind.Player) {
      const p = e as Player;
      e.gravityRange = gravityRange(e.mass, p.compressionLevel, cfg);
      e.gravityMultiplier = gravityMultiplier(gravityLevel(e.mass, p.compressionLevel, cfg), cfg);
    } else {
      e.gravityRange = gravityRange(e.mass, 0, cfg);
      e.gravityMultiplier = 1;
    }
  }
}

/**
 * Exaggerated Newtonian gravity between all entities:
 *
 *   F = G * (m1 * m2)^exponent / (d² + softening²)
 *
 * The force on a target uses the multiplier, the range and the softening of
 * the SOURCE, so compression raises outgoing gravity only. Gravity fades to
 * zero at the edge of the source's range.
 *
 * Limits on players (game rules, not physics):
 *  - one predator (a player that can absorb the target) pulls at most
 *    `predatorPullLimit`: strong at contact, weaker with every unit of
 *    distance, so a player far out escapes even without boost;
 *  - bodies that cannot absorb the target pull it together with at most a
 *    fraction of its normal thrust;
 *  - the sum never exceeds a fraction of the boost thrust;
 *  - a boosting player feels only `boostGravityScale` of it, so boost always
 *    gets out of a well (a blazing player feels none at all).
 *
 * Forces only accumulate here. Nothing moves until the integrator runs, so the
 * result does not depend on the order of the entities.
 *
 * Two passes find the pairs with the spatial hash:
 *  1. Players and heavy neutral objects pull every entity in their range.
 *  2. Light neutral objects pull only players (their pull on other neutral
 *     objects is negligible), so each player collects them from its own
 *     neighborhood. This gives the same forces with far fewer pair checks.
 */
export function accumulateGravity(world: World): void {
  const cfg = world.config;
  const g = cfg.gravity;
  const entities = world.entities;
  const hash = world.hash;
  const lightLimit = g.neutralSourceMinMassForNeutrals;

  // Pass 1: sources that pull everything.
  for (let i = 0; i < entities.length; i++) {
    const s = entities[i];
    if (s.mass < g.minSourceMass) continue;
    if (s.kind !== Kind.Player && s.mass < lightLimit) continue;
    const count = hash.query(s.x, s.y, s.gravityRange, neighbors);
    for (let k = 0; k < count; k++) {
      const j = neighbors[k];
      if (j !== i) addPull(s, entities[j], world);
    }
  }

  // Pass 2: light neutral sources on players.
  if (lightLimit > 0) {
    const maxLightRange = gravityRange(lightLimit, 0, cfg);
    for (const t of world.players) {
      const count = hash.query(t.x, t.y, maxLightRange, neighbors);
      for (let k = 0; k < count; k++) {
        const s = entities[neighbors[k]];
        if (s.kind === Kind.Player || s.mass >= lightLimit || s.mass < g.minSourceMass) continue;
        addPull(s, t, world);
      }
    }
  }

  // Turn the summed force into acceleration and apply the global limits.
  for (let i = 0; i < entities.length; i++) {
    const e = entities[i];
    if (e.kind === Kind.Player) {
      const p = e as Player;
      // Trapped: the predators alone pull harder than the player's own thrust,
      // so only boost gets it out (and boost then heats it up, FireSystem).
      const own = p.thrustAccel * p.mass;
      p.trapped = p.gfx * p.gfx + p.gfy * p.gfy > own * own;
      // Bodies that cannot absorb the player may together pull it with at
      // most a fraction of its own thrust: only a predator can trap it.
      const maxNon = g.nonPredatorPullFactor * p.thrustAccel * p.mass;
      const non2 = p.nfx * p.nfx + p.nfy * p.nfy;
      const k = non2 > maxNon * maxNon ? maxNon / Math.sqrt(non2) : 1;
      p.gfx += p.nfx * k;
      p.gfy += p.nfy * k;
      limitGravity(e, Math.min(g.maxPlayerAccel, g.boostEscapeFraction * p.boostThrustAccel));
      // Boost breaks free (the boost state of the last tick: BoostSystem runs after gravity).
      if (p.boosting) {
        p.gx *= g.boostGravityScale;
        p.gy *= g.boostGravityScale;
      }
    } else {
      limitGravity(e, g.maxNeutralAccel);
    }
  }
}

/** Adds the pull of source `s` on target `t` to the target's force accumulator. */
function addPull(s: Entity, t: Entity, world: World): void {
  // A fresh droplet and the player that released it ignore each other.
  if (t.ownerId === s.id && t.ownerImmune > 0) return;
  if (s.ownerId === t.id && s.ownerImmune > 0) return;
  // A blazing player flies straight (fire mode).
  if (t.kind === Kind.Player && (t as Player).blazing && world.config.fire.ignoreGravity) return;
  const dx = s.x - t.x;
  const dy = s.y - t.y;
  const d2 = dx * dx + dy * dy;
  const range = s.gravityRange;
  if (d2 >= range * range || d2 < 1e-6) return;
  const g = world.config.gravity;
  const d = Math.sqrt(d2);

  let falloff = 1;
  const fadeStart = range * (1 - g.edgeFadeFraction);
  if (d > fadeStart) {
    const u = (range - d) / (range - fadeStart);
    falloff = u * u * (3 - 2 * u);
  }

  let force = ((g.G * s.massPow * s.gravityMultiplier * t.massPow) / (d2 + s.softening2)) * falloff;

  if (t.kind === Kind.Player) {
    const predator =
      s.kind === Kind.Player && s.mass >= t.mass * world.config.absorption.ratio && (s as Player).regroupTimer <= 0;
    if (!predator) {
      const inv = force / d;
      t.nfx += dx * inv;
      t.nfy += dy * inv;
      return;
    }
    const limit =
      predatorPullLimit(d, s.radius + t.radius, range, (t as Player).boostThrustAccel, world.config) *
      predatorPullRatioShare(s.mass, t.mass, world.config) *
      t.mass;
    if (force > limit) force = limit;
  } else if (s.kind !== Kind.Player) {
    force *= g.neutralMutualScale;
  }

  const inv = force / d;
  t.gfx += dx * inv;
  t.gfy += dy * inv;
}

function limitGravity(e: Entity, maxAccel: number): void {
  let ax = e.gfx / e.mass;
  let ay = e.gfy / e.mass;
  const a2 = ax * ax + ay * ay;
  if (a2 > maxAccel * maxAccel) {
    const s = maxAccel / Math.sqrt(a2);
    ax *= s;
    ay *= s;
  }
  e.gx = ax;
  e.gy = ay;
}
