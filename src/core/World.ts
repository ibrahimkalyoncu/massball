import { Kind, type Entity } from '../entities/Entity';
import { DROPLET_TYPE, FRAGMENT_TYPE, Neutral } from '../entities/Particle';
import { Player } from '../entities/Player';
import { resolveCollisions } from '../physics/CollisionSystem';
import { accumulateGravity, prepareGravity } from '../physics/GravitySystem';
import { integrate } from '../physics/Integrator';
import { getCompressionLevel, neutralRadius } from '../physics/MassModel';
import { SpatialHash } from '../physics/SpatialHash';
import { updateAbsorption } from '../systems/AbsorptionSystem';
import { updateBoost } from '../systems/BoostSystem';
import { applyAbilities, applyShields, updateTimers } from '../systems/CombatSystem';
import { refreshPlayerDerived, updateCompression } from '../systems/CompressionSystem';
import { updateDecay } from '../systems/DecaySystem';
import { applyFireContacts, updateBurning, updateHeat } from '../systems/FireSystem';
import { applyFireballWalls, updateFlameRings, updateRingPieces, type Fireball } from '../systems/FlameRingSystem';
import { applyMovementForces, prepareMovement } from '../systems/MovementSystem';
import { updateFragments } from '../systems/ShatterSystem';
import { findPlayerSpawnPoint, updateSpawns } from '../systems/SpawnSystem';
import { updateStats } from '../systems/StatsSystem';
import { applyStoneHits, updateStoneItems, updateStoneTimers, type StoneItem } from '../systems/StoneSystem';
import type { GameEvent, KillCause } from './Events';
import { SLIME_COLORS, type GameConfig } from './GameConfig';
import { Random } from './Random';

export type KillListener = (victim: Player, killer: Player, cause: KillCause) => void;

/**
 * The simulation state and the fixed-timestep update. It has no rendering,
 * DOM or timing code, so it runs the same in the browser, in tests, in the
 * benchmark and on the multiplayer server (networking/Room).
 */
export class World {
  readonly config: GameConfig;
  readonly rng: Random;
  readonly hash: SpatialHash;

  /** All live entities. Indices are stable between two flushes. */
  entities: Entity[] = [];
  players: Player[] = [];
  private readonly playerById = new Map<number, Player>();

  private pendingAdd: Entity[] = [];
  private hasRemovals = false;
  private stepping = false;
  private nextId = 1;

  /** Events since the last time a consumer drained them. */
  events: GameEvent[] = [];
  readonly killListeners: KillListener[] = [];

  /** Natural neutral objects per type, and all neutral objects (with droplets). */
  readonly neutralCounts: number[];
  neutralTotal = 0;
  /** Shatter pieces that still belong to a player (0 = the regroup pass can skip). */
  ownedFragments = 0;
  /**
   * The owned shatter pieces, so the regroup pass does not scan every entity.
   * It can hold removed or released pieces until ShatterSystem compacts it.
   */
  readonly fragments: Neutral[] = [];
  /** Flame ring pieces that fly to the player that made the ring (FlameRingSystem). */
  readonly ringPieces: Neutral[] = [];
  /** Fireballs of closed flame rings that count down to their blast (FlameRingSystem). */
  readonly fireballs: Fireball[] = [];
  /** Id of the last fireball. */
  fireballSerial = 0;
  /**
   * The king: the player with the most points in this life, with the crown
   * (-1: none). StatsSystem sets it; online, the server sends it.
   */
  kingId = -1;
  /** The match (systems/MatchSystem): its number and the world time when it ends (Infinity: no match). */
  matchId = 0;
  matchEndsAt = Infinity;
  private readonly skinCounts = new Int32Array(SLIME_COLORS.length);

  /** Stone items (StoneSystem). Empty until the arena is filled. */
  readonly stoneItems: StoneItem[] = [];

  /** Mass waiting to come back into the arena as droplets (decay, leftovers). */
  arenaMassPool = 0;
  readonly spawnState: { typeBudget: number[] };

  tick = 0;
  time = 0;

  constructor(config: GameConfig) {
    this.config = config;
    this.rng = new Random(config.world.seed);
    this.hash = new SpatialHash(0, 0, config.world.width, config.world.height, config.simulation.cellSize);
    this.neutralCounts = config.neutrals.types.map(() => 0);
    this.spawnState = { typeBudget: config.neutrals.types.map(() => 0) };
  }

  get dt(): number {
    return 1 / this.config.simulation.tickRate;
  }

  getPlayer(id: number): Player | undefined {
    return this.playerById.get(id);
  }

  /**
   * One fixed simulation tick. Every phase reads the state the previous phase
   * left, and nothing moves before all forces are known.
   */
  step(): void {
    const dt = this.dt;
    const prof = this.profiler;
    let t = prof ? performance.now() : 0;
    this.stepping = true;
    this.flush();
    // The events of this tick start here (StatsSystem counts them).
    const firstEvent = this.events.length;

    // 1. Capture the current state (render interpolation uses it).
    const entities = this.entities;
    for (let i = 0; i < entities.length; i++) {
      const e = entities[i];
      e.prevX = e.x;
      e.prevY = e.y;
    }
    updateTimers(this, dt);
    updateStoneTimers(this, dt);

    // 2. Spatial hash for neighbor search.
    this.hash.build(entities);
    if (prof) t = this.mark(prof, 'hash', t);

    // 3-4. Gravity between all pairs in range, summed as vectors.
    prepareMovement(this, dt);
    prepareGravity(this);
    accumulateGravity(this);
    if (prof) t = this.mark(prof, 'gravity', t);

    // 5-6. Boost state, movement thrust, abilities, returning shatter pieces and flame ring pieces.
    updateBoost(this, dt);
    applyMovementForces(this, dt);
    applyAbilities(this);
    updateFragments(this);
    updateRingPieces(this);
    if (prof) t = this.mark(prof, 'movement', t);

    // 7. Integrate acceleration, velocity and position for everyone at once.
    integrate(this, dt);
    if (prof) t = this.mark(prof, 'integrate', t);

    // 8. Heat from the new speed; stone hits, fire contacts, flame rings
    //    (new fireballs, countdowns, blasts), collisions, the shields after a
    //    push, the fireball walls and absorption on the new positions, then
    //    the stone items.
    this.hash.build(entities);
    updateHeat(this, dt);
    applyStoneHits(this);
    applyFireContacts(this);
    updateFlameRings(this, dt);
    resolveCollisions(this);
    applyShields(this);
    applyFireballWalls(this);
    updateAbsorption(this);
    updateStoneItems(this, dt);
    if (prof) t = this.mark(prof, 'contacts', t);

    // 9. Mass-driven state, the life stats (before the flush, so the players
    //    that died in this tick still count), then apply all adds and removes together.
    updateDecay(this, dt);
    updateBurning(this, dt);
    updateCompression(this);
    updateSpawns(this, dt);
    updateStats(this, firstEvent, dt);
    this.flush();
    this.hash.build(this.entities);
    if (prof) this.mark(prof, 'spawn+flush', t);

    this.tick++;
    this.time += dt;
    this.stepping = false;
  }

  /** Optional phase timer (debug overlay, benchmark). */
  profiler: ((phase: string, ms: number) => void) | null = null;

  private mark(prof: (phase: string, ms: number) => void, phase: string, t0: number): number {
    const now = performance.now();
    prof(phase, now - t0);
    return now;
  }

  // ---------------------------------------------------------------- spawning

  /** Spawns a player at a safe place, with spawn protection. */
  spawnPlayer(name: string, isBot: boolean, mass = this.config.mass.initial): Player {
    const pos = findPlayerSpawnPoint(this, mass);
    const p = this.createPlayer(name, isBot, mass, pos.x, pos.y);
    p.spawnProtection = this.config.spawn.protectionTime;
    this.events.push({ type: 'spawn', playerId: p.id });
    return p;
  }

  /** Adds a player at an exact position (no protection). Tests use it too. */
  createPlayer(name: string, isBot: boolean, mass: number, x: number, y: number): Player {
    const p = new Player(this.nextId++, name, isBot, mass, this.time);
    p.skin = this.pickSkin(p.id);
    p.color = SLIME_COLORS[p.skin];
    p.setPosition(x, y);
    p.compressionLevel = getCompressionLevel(mass, this.config);
    refreshPlayerDerived(this, p);
    this.add(p);
    return p;
  }

  /**
   * The body color for a new player: the one that the fewest players in the
   * arena have. The search starts at a place that depends on the id, so equal
   * counts do not always give the same color. It does not use the RNG, so
   * the simulation stays the same with or without colors.
   */
  private pickSkin(id: number): number {
    const n = SLIME_COLORS.length;
    const counts = this.skinCounts;
    counts.fill(0);
    for (const p of this.players) if (p.alive) counts[p.skin]++;
    const start = (id * 7) % n;
    let best = start;
    for (let k = 1; k < n; k++) {
      const i = (start + k) % n;
      if (counts[i] < counts[best]) best = i;
    }
    return best;
  }

  spawnNeutral(x: number, y: number, typeIndex: number): Neutral {
    const type = this.config.neutrals.types[typeIndex];
    const id = this.nextId++;
    const color = type.palette ? type.palette[(id * 7) % type.palette.length] : type.color;
    const n = new Neutral(id, type.mass, color, typeIndex, this.rng.angle());
    n.radius = neutralRadius(type.mass, this.config);
    n.setPosition(x, y);
    this.neutralCounts[typeIndex]++;
    this.neutralTotal++;
    this.add(n);
    return n;
  }

  /** A loose droplet (boost, shatter spray, decay). `ownerId` -1 = no owner. */
  spawnDroplet(
    x: number,
    y: number,
    vx: number,
    vy: number,
    mass: number,
    ownerId: number,
    ownerImmune: number,
    color: number,
  ): Neutral {
    const n = new Neutral(this.nextId++, mass, color, DROPLET_TYPE, this.rng.angle());
    n.radius = neutralRadius(mass, this.config);
    n.setPosition(x, y);
    n.vx = vx;
    n.vy = vy;
    n.ownerId = ownerId;
    n.ownerImmune = ownerImmune;
    n.bornAt = this.time;
    this.neutralTotal++;
    this.add(n);
    return n;
  }

  /**
   * A shatter piece of player `ownerId`. Until the regroup time ends, the owner
   * and the piece do not attract each other (the piece steers back by itself)
   * and anyone heavy enough can absorb it.
   */
  spawnFragment(x: number, y: number, vx: number, vy: number, mass: number, radius: number, ownerId: number, regroupTime: number, color: number): Neutral {
    const n = new Neutral(this.nextId++, mass, color, FRAGMENT_TYPE, this.rng.angle());
    n.radius = radius;
    n.setPosition(x, y);
    n.vx = vx;
    n.vy = vy;
    n.ownerId = ownerId;
    n.ownerImmune = regroupTime + 1;
    n.bornAt = this.time;
    this.neutralTotal++;
    this.ownedFragments++;
    this.fragments.push(n);
    this.add(n);
    return n;
  }

  /** A shatter piece whose owner is gone becomes ordinary food. */
  releaseFragment(n: Neutral): void {
    if (n.ownerId < 0) return;
    n.ownerId = -1;
    n.ownerImmune = 0;
    this.ownedFragments--;
  }

  private add(e: Entity): void {
    this.pendingAdd.push(e);
    if (!this.stepping) this.flush();
  }

  /**
   * Adds an entity that this world does not create itself: the network client
   * mirrors the bodies of the server with it. It joins at the next flush().
   */
  insert(e: Entity): void {
    this.pendingAdd.push(e);
  }

  // ---------------------------------------------------------------- removal

  /** Marks an entity for removal. It leaves the arrays at the next flush. */
  removeEntity(e: Entity): void {
    e.alive = false;
    this.hasRemovals = true;
    if (!this.stepping) this.flush();
  }

  /** Like removeEntity, but without the flush: many removals, then one flush() (network mirror). */
  discard(e: Entity): void {
    e.alive = false;
    this.hasRemovals = true;
  }

  /**
   * Bookkeeping when `killer` kills `victim`; the caller already moved or
   * released its mass. StatsSystem counts the kill from the event.
   */
  onPlayerKilled(victim: Player, killer: Player, cause: KillCause): void {
    this.arenaMassPool += victim.boostDebt + victim.burnDebt;
    victim.boostDebt = 0;
    victim.burnDebt = 0;
    this.events.push({
      type: 'playerKilled',
      victimId: victim.id,
      victimName: victim.name,
      killerId: killer.id,
      killerName: killer.name,
      cause,
    });
    for (const listener of this.killListeners) listener(victim, killer, cause);
  }

  /** Removes a player without a killer (for example when a human leaves). */
  removePlayer(p: Player): void {
    if (!p.alive) return;
    this.arenaMassPool += p.mass + p.boostDebt + p.burnDebt;
    p.boostDebt = 0;
    p.burnDebt = 0;
    this.removeEntity(p);
  }

  /** Applies pending removals and additions and refreshes indices. */
  flush(): void {
    let playersChanged = false;
    if (this.hasRemovals) {
      const list = this.entities;
      let w = 0;
      for (let r = 0; r < list.length; r++) {
        const e = list[r];
        if (e.alive) {
          list[w] = e;
          e.index = w;
          w++;
          continue;
        }
        if (this.forget(e)) playersChanged = true;
      }
      list.length = w;
      this.hasRemovals = false;
    }
    if (this.pendingAdd.length > 0) {
      for (const e of this.pendingAdd) {
        if (!e.alive) {
          this.forget(e);
          continue;
        }
        e.index = this.entities.length;
        this.entities.push(e);
        if (e.kind === Kind.Player) {
          this.playerById.set(e.id, e as Player);
          playersChanged = true;
        }
      }
      this.pendingAdd.length = 0;
    }
    if (playersChanged) {
      this.players = this.entities.filter((e): e is Player => e.kind === Kind.Player);
    }
    if (!this.stepping) this.hash.build(this.entities);
  }

  /** Updates the counters for a removed entity. Returns true for a player. */
  private forget(e: Entity): boolean {
    if (e.kind === Kind.Neutral) {
      const t = (e as Neutral).typeIndex;
      if (t >= 0) this.neutralCounts[t]--;
      else if (t === FRAGMENT_TYPE && e.ownerId >= 0) this.ownedFragments--;
      this.neutralTotal--;
      return false;
    }
    this.playerById.delete(e.id);
    return true;
  }

  /** Sum of all mass in the world, including mass in transit. Used by tests. */
  totalMass(): number {
    let m = this.arenaMassPool;
    for (const e of this.entities) m += e.mass;
    for (const e of this.pendingAdd) m += e.mass;
    for (const p of this.players) m += p.boostDebt + p.burnDebt;
    return m;
  }

  drainEvents(): GameEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }
}
