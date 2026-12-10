import { describe, expect, it } from 'vitest';
import { BotManager, type BotBrain } from '../src/ai/BotController';
import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { lifeStats, scoreLife } from '../src/core/Score';
import { World } from '../src/core/World';
import { Kind } from '../src/entities/Entity';
import type { Player } from '../src/entities/Player';
import { ByteReader, ByteWriter } from '../src/networking/Bytes';
import {
  CloseCode,
  deathStats,
  decodeSnapshot,
  encodeText,
  moveStep,
  PROTOCOL_VERSION,
  type DeathInfo,
  type ServerTextMessage,
  type Snapshot,
} from '../src/networking/Protocol';
import { RemoteWorld } from '../src/networking/RemoteWorld';
import { cleanName, Room, type Connection, type RoomClient } from '../src/networking/Room';
import { formFireball } from '../src/systems/FlameRingSystem';

type Message = { text: ServerTextMessage } | { snap: Snapshot; bytes: number };

class FakeConnection implements Connection {
  readonly inbox: Message[] = [];
  closedWith = -1;
  private step = 1;

  send(data: string | ArrayBuffer): void {
    if (typeof data === 'string') {
      const text = JSON.parse(data) as ServerTextMessage;
      if (text.t === 'welcome') this.step = moveStep(text.width, text.height);
      this.inbox.push({ text });
    } else {
      this.inbox.push({ snap: decodeSnapshot(data, this.step), bytes: data.byteLength });
    }
  }

  close(code: number): void {
    this.closedWith = code;
  }

  take(): Message[] {
    return this.inbox.splice(0, this.inbox.length);
  }
}

function smallConfig(): GameConfig {
  const cfg = createConfig();
  cfg.world.width = 2400;
  cfg.world.height = 2400;
  for (const t of cfg.neutrals.types) t.count = Math.round(t.count / 4);
  cfg.bots.count = 6;
  return cfg;
}

function connect(room: Room): { conn: FakeConnection; client: RoomClient } {
  const conn = new FakeConnection();
  const client = room.connect(conn);
  if (!client) throw new Error('room full');
  room.message(client, encodeText({ t: 'hello', v: PROTOCOL_VERSION, aspect: 2 }));
  return { conn, client };
}

/** Feeds the server messages into the client copy in their order, as OnlineSession does. */
function feed(remote: RemoteWorld, messages: Message[]): void {
  for (const m of messages) {
    if ('snap' in m) {
      remote.addSnapshot(m.snap);
      continue;
    }
    const t = m.text;
    if (t.t === 'players') remote.addPlayers(t.list);
    else if (t.t === 'events') remote.addEvents(t.list);
    else if (t.t === 'died') remote.addDeath(t.tick, t.killerId, t.info);
  }
}

/** A copy with no render delay: after a long batch of ticks it jumps to the newest snapshot. */
function mirror(cfg: GameConfig): RemoteWorld {
  return new RemoteWorld(cfg, cfg.simulation.tickRate, 0);
}

function expectSameState(room: Room, client: RoomClient, remote: RemoteWorld): void {
  const world = room.world;
  const copy = remote.world;
  expect(copy.players.map((p) => p.id).sort()).toEqual(world.players.map((p) => p.id).sort());
  for (const p of world.players) {
    const q = copy.getPlayer(p.id);
    expect(q).toBeDefined();
    if (!q) continue;
    expect(q.x).toBeCloseTo(p.x, 2);
    expect(q.y).toBeCloseTo(p.y, 2);
    expect(q.mass).toBeCloseTo(p.mass, 1);
    expect(q.compressionLevel).toBe(p.compressionLevel);
    expect(q.radius).toBeCloseTo(p.radius, 1);
    expect(q.blazing).toBe(p.blazing);
  }
  const neutralIds = copy.entities.filter((e) => e.kind === Kind.Neutral).map((e) => e.id);
  expect(neutralIds.sort((a, b) => a - b)).toEqual([...client.known.keys()].sort((a, b) => a - b));
  for (const id of neutralIds) {
    const e = copy.entities.find((x) => x.id === id);
    const s = world.entities.find((x) => x.id === id);
    expect(s).toBeDefined();
    if (!e || !s) continue;
    // Moves are sent from 0.2 units on, in steps of size / 65535.
    expect(Math.abs(e.x - s.x)).toBeLessThan(0.25);
    expect(Math.abs(e.y - s.y)).toBeLessThan(0.25);
    expect(e.mass).toBeCloseTo(s.mass, 2);
    expect(e.ownerId).toBe(s.ownerId);
  }
}

describe('bytes', () => {
  it('reads back what it wrote, and clamps integers', () => {
    const w = new ByteWriter(4);
    w.u8(300);
    w.i8(-3);
    w.u16(65535);
    w.i16(-40000);
    w.u32(4000000000);
    w.f32(1.5);
    const r = new ByteReader(w.toArrayBuffer());
    expect([r.u8(), r.i8(), r.u16(), r.i16(), r.u32(), r.f32()]).toEqual([255, -3, 65535, -32768, 4000000000, 1.5]);
    expect(r.remaining).toBe(0);
  });
});

describe('player names', () => {
  it('keeps letters, removes control characters and limits the length', () => {
    expect(cleanName('  Halil\u0000\n ')).toBe('Halil');
    expect(cleanName('ÇağrıŞükrü1234567890')).toBe('ÇağrıŞükrü123456');
    expect(cleanName('')).toBe('Player');
    expect(cleanName(42)).toBe('Player');
  });
});

describe('room', () => {
  it('closes a client with another protocol version', () => {
    const room = new Room(smallConfig());
    const conn = new FakeConnection();
    const client = room.connect(conn);
    if (!client) throw new Error('room full');
    room.message(client, JSON.stringify({ t: 'hello', v: PROTOCOL_VERSION + 1, aspect: 2 }));
    expect(conn.closedWith).toBe(CloseCode.Version);
    expect(room.clientCount).toBe(0);
  });

  it('welcomes a client, spawns its player and moves it with the input', () => {
    const cfg = smallConfig();
    const room = new Room(cfg);
    const { conn, client } = connect(room);
    const first = conn.take();
    expect(first[0]).toEqual({ text: expect.objectContaining({ t: 'welcome', v: PROTOCOL_VERSION, levels: cfg.compression.enabled }) });
    expect(first[1]).toEqual({ text: expect.objectContaining({ t: 'players' }) });

    room.message(client, encodeText({ t: 'join', name: 'Halil' }));
    const p = room.world.getPlayer(client.playerId);
    expect(p?.name).toBe('Halil');
    for (let i = 0; i < 2; i++) room.tick();
    const messages = conn.take();
    const snaps = messages.flatMap((m) => ('snap' in m ? [m.snap] : []));
    expect(snaps.length).toBe(1);
    expect(snaps[0].you).toBe(client.playerId);
    expect(messages.some((m) => 'text' in m && m.text.t === 'players' && m.text.list.some((i) => i.name === 'Halil'))).toBe(true);

    const x0 = p?.x ?? 0;
    room.message(client, encodeText({ t: 'input', seq: 1, mx: 1, my: 0, b: 0 }));
    for (let i = 0; i < 12; i++) {
      room.message(client, encodeText({ t: 'input', seq: 2 + i, mx: 1, my: 0, b: 0 }));
      room.tick();
    }
    expect((p?.x ?? 0) - x0).toBeGreaterThan(20);
  });

  it('stops a player whose input stopped coming', () => {
    const room = new Room(smallConfig());
    const { client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    room.message(client, encodeText({ t: 'input', seq: 1, mx: 1, my: 0, b: 1 }));
    for (let i = 0; i < 30; i++) room.tick();
    const p = room.world.getPlayer(client.playerId);
    expect(p?.command.moveX).toBe(0);
    expect(p?.command.boost).toBe(false);
  });

  it('keeps the client copy equal to the server arena', () => {
    const cfg = smallConfig();
    const room = new Room(cfg);
    const { conn, client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'Mirror' }));
    const remote = mirror(createConfig());
    let seq = 0;
    let eaten = 0;
    for (let round = 0; round < 6; round++) {
      for (let i = 0; i < 40; i++) {
        // Steer in a circle with boost now and then: food moves, droplets appear and go.
        const a = (round * 40 + i) * 0.05;
        room.message(client, encodeText({ t: 'input', seq: ++seq, mx: Math.cos(a), my: Math.sin(a), b: i % 20 < 8 ? 1 : 0 }));
        room.tick();
      }
      feed(remote, conn.take());
      remote.update(0);
      expect(remote.localId).toBe(client.playerId >= 0 ? client.playerId : -1);
      expectSameState(room, client, remote);
      eaten += remote.world.drainEvents().filter((e) => e.type === 'absorb' && e.preyKind === Kind.Neutral).length;
    }
    // Food absorptions come as packed records and become absorb events on the client.
    expect(eaten).toBeGreaterThan(0);
  });

  it('sends a small delta after the first snapshot', () => {
    const room = new Room(smallConfig());
    const { conn, client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    for (let i = 0; i < 2; i++) room.tick();
    const first = conn.take().flatMap((m) => ('snap' in m ? [m.bytes] : []));
    for (let i = 0; i < 2; i++) room.tick();
    const second = conn.take().flatMap((m) => ('snap' in m ? [m.bytes] : []));
    expect(first[0]).toBeGreaterThan(second[0] * 2);
    expect(second[0]).toBeLessThan(6000);
  });

  it('tells the client about its death at the right tick', () => {
    const cfg = smallConfig();
    const room = new Room(cfg);
    const { conn, client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'Victim' }));
    const remote = mirror(createConfig());
    const deaths: { killerId: number; info: DeathInfo }[] = [];
    remote.onDied = (killerId, info) => deaths.push({ killerId, info });
    for (let i = 0; i < 4; i++) room.tick();
    feed(remote, conn.take());
    remote.update(0);

    const victim = room.world.getPlayer(client.playerId);
    if (!victim) throw new Error('no player');
    victim.spawnProtection = 0;
    // Stats of the life so far: they go to the client with the death.
    victim.stats.bites = 2;
    victim.stats.burns = 1;
    const big = room.world.createPlayer('Big', true, victim.mass * 20, victim.x + 1, victim.y);
    let deathTime = 0;
    room.world.killListeners.push((v) => {
      if (v === victim) deathTime = room.world.time;
    });
    for (let i = 0; i < 40 && client.playerId >= 0; i++) room.tick();
    expect(client.playerId).toBe(-1);
    for (let i = 0; i < 40; i++) room.tick();
    feed(remote, conn.take());
    remote.update(0);
    expect(deaths).toHaveLength(1);
    expect(deaths[0].killerId).toBe(big.id);
    expect(deaths[0].info).toEqual(expect.objectContaining({ killerName: 'Big', cause: 'absorbed', levels: cfg.compression.enabled }));
    // The life stats came through, and the client computes the same score as the server would.
    const stats = deathStats(deaths[0].info);
    expect(stats).toEqual(lifeStats(victim, deathTime));
    expect(stats).toEqual(expect.objectContaining({ bites: 2, burns: 1, kills: 0 }));
    expect(stats.timeAlive).toBeGreaterThan(0);
    expect(scoreLife(stats, cfg.score)).toEqual(scoreLife(lifeStats(victim, deathTime), cfg.score));
    expect(remote.world.getPlayer(victim.id)).toBeUndefined();
    expect(remote.focusId).toBe(big.id);

    // Play again: a new player for the same connection.
    room.message(client, encodeText({ t: 'join', name: 'Victim' }));
    expect(client.playerId).toBeGreaterThan(big.id);
  });

  it('sends a fireball with its countdown and its blast to the client', () => {
    const cfg = smallConfig();
    const room = new Room(cfg);
    const { conn, client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    for (let i = 0; i < 2; i++) room.tick();
    const me = room.world.getPlayer(client.playerId);
    if (!me) throw new Error('no player');
    me.spawnProtection = 0;
    // A ring around the client's player, closed by a player at the other side of the arena (too light to kill it).
    const owner = room.world.createPlayer('Owner', true, 120, me.x > 1200 ? 150 : 2250, me.y);
    const h = 150;
    formFireball(room.world, owner, [me.x - h, me.y - h, me.x + h, me.y - h, me.x + h, me.y + h, me.x - h, me.y + h]);
    const remote = mirror(createConfig());
    for (let i = 0; i < Math.round((cfg.fire.ring.fuse + 0.3) * cfg.simulation.tickRate); i++) room.tick();
    feed(remote, conn.take());
    remote.update(0);
    const events = remote.world.drainEvents();
    const counts = events.flatMap((e) => (e.type === 'fireball' ? [Math.ceil(e.left - 1e-3)] : []));
    expect(counts).toEqual([3, 2, 1]);
    const first = events.find((e) => e.type === 'fireball');
    expect(first?.type === 'fireball' && first.trapped).toEqual([me.id]);
    const types = events.map((e) => e.type).filter((t) => t === 'flameRing' || t === 'fireball' || t === 'fireballBlast');
    expect(types).toEqual(['flameRing', 'fireball', 'fireball', 'fireball', 'fireballBlast']);
  });

  it('removes the player of a client that leaves', () => {
    const room = new Room(smallConfig());
    const { client } = connect(room);
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    const id = client.playerId;
    room.disconnect(client);
    room.tick();
    expect(room.world.getPlayer(id)).toBeUndefined();
    expect(room.humanCount).toBe(0);
  });
});

/** The body of a live bot. */
function botPlayer(world: World, brain: BotBrain): Player {
  const p = world.getPlayer(brain.playerId);
  if (!p) throw new Error('no bot player');
  return p;
}

/** A death as the arena makes it: the kill listeners run, then the body leaves. */
function killPlayer(world: World, victim: Player, killer: Player): void {
  world.onPlayerKilled(victim, killer, 'absorbed');
  world.removePlayer(victim);
}

function join(room: Room, name: string): { conn: FakeConnection; client: RoomClient } {
  const c = connect(room);
  room.message(c.client, encodeText({ t: 'join', name }));
  return c;
}

/** True when `brains` holds the same bots in the same order. */
function sameBots(brains: readonly BotBrain[], expected: readonly BotBrain[]): boolean {
  return brains.length === expected.length && brains.every((b, i) => b === expected[i]);
}

describe('bots', () => {
  it('removes extra bots at once: the dead ones first, then the fewest points, then the lighter one', () => {
    const world = new World(smallConfig());
    const bots = new BotManager(world);
    bots.spawnBots(5);
    const [a, b, c, d, dead] = bots.brains;
    botPlayer(world, a).banked = 500;
    const pb = botPlayer(world, b);
    const pc = botPlayer(world, c);
    pb.banked = 100;
    pc.banked = 100;
    // Equal points: the lighter bot leaves first.
    pb.mass = 300;
    botPlayer(world, d).banked = 900;
    // A dead bot that waits for its respawn leaves first, even with the most points.
    const deadPlayer = botPlayer(world, dead);
    deadPlayer.banked = 5000;
    killPlayer(world, deadPlayer, botPlayer(world, d));
    expect(dead.playerId).toBe(-1);

    bots.setTarget(4);
    expect(sameBots(bots.brains, [a, b, c, d])).toBe(true);
    bots.setTarget(3);
    expect(sameBots(bots.brains, [a, b, d])).toBe(true);
    expect(world.getPlayer(pc.id)).toBeUndefined();
    expect(c.playerId).toBe(-1);
    bots.setTarget(2);
    expect(sameBots(bots.brains, [a, d])).toBe(true);
    expect(world.players.filter((p) => p.isBot)).toHaveLength(2);

    // Up again: new bots spawn at once, with free names.
    bots.setTarget(4);
    expect(bots.brains).toHaveLength(4);
    expect(new Set(bots.brains.map((x) => x.name)).size).toBe(4);
    for (const x of bots.brains) expect(world.getPlayer(x.playerId)?.alive).toBe(true);
  });

  it('keeps all bots without a target (solo play): a dead bot respawns', () => {
    const world = new World(smallConfig());
    const bots = new BotManager(world);
    bots.spawnBots(3);
    const brains = [...bots.brains];
    killPlayer(world, botPlayer(world, brains[0]), botPlayer(world, brains[1]));
    const ticks = Math.ceil(world.config.bots.respawnDelayMax / world.dt) + 2;
    for (let i = 0; i < ticks; i++) {
      bots.update(world.dt);
      world.step();
    }
    expect(sameBots(bots.brains, brains)).toBe(true);
    expect(brains[0].playerId).toBeGreaterThan(0);
  });

  it('removes the bot at the bottom of the ranking at once when a human joins', () => {
    const room = new Room(smallConfig());
    const world = room.world;
    const brains = [...room.bots.brains];
    expect(brains).toHaveLength(6);
    brains.forEach((b, i) => (botPlayer(world, b).banked = 1000 + i * 100));
    const bottom = botPlayer(world, brains[3]);
    bottom.banked = 0;

    join(room, 'A');
    expect(sameBots(room.bots.brains, [brains[0], brains[1], brains[2], brains[4], brains[5]])).toBe(true);
    expect(world.getPlayer(bottom.id)).toBeUndefined();
    expect(world.players.filter((p) => p.isBot)).toHaveLength(5);

    join(room, 'B');
    expect(sameBots(room.bots.brains, [brains[1], brains[2], brains[4], brains[5]])).toBe(true);
    room.tick();
    expect(world.players.filter((p) => p.isBot)).toHaveLength(4);
  });

  it('removes a dead bot before a live one when a human joins', () => {
    const room = new Room(smallConfig());
    const world = room.world;
    const brains = [...room.bots.brains];
    const dead = brains[2];
    const victim = botPlayer(world, dead);
    victim.banked = 5000;
    killPlayer(world, victim, botPlayer(world, brains[0]));
    const live = brains.filter((b) => b !== dead);
    const bodies = live.map((b) => botPlayer(world, b));

    join(room, 'A');
    expect(sameBots(room.bots.brains, live)).toBe(true);
    for (const p of bodies) expect(p.alive).toBe(true);
    // The dead bot does not come back.
    const ticks = Math.ceil(world.config.bots.respawnDelayMax / world.dt) + 2;
    for (let i = 0; i < ticks; i++) room.tick();
    expect(room.bots.brains).toHaveLength(5);
    expect(room.bots.brains).not.toContain(dead);
  });

  it('keeps the bots when a human dies and plays again', () => {
    const room = new Room(smallConfig());
    const world = room.world;
    const { client } = join(room, 'A');
    const brains = [...room.bots.brains];
    expect(brains).toHaveLength(5);
    const me = world.getPlayer(client.playerId);
    if (!me) throw new Error('no player');

    killPlayer(world, me, botPlayer(world, brains[0]));
    expect(client.playerId).toBe(-1);
    expect(room.humanCount).toBe(1);
    expect(sameBots(room.bots.brains, brains)).toBe(true);
    for (let i = 0; i < 10; i++) room.tick();
    expect(sameBots(room.bots.brains, brains)).toBe(true);

    room.message(client, encodeText({ t: 'join', name: 'A' }));
    expect(world.getPlayer(client.playerId)?.alive).toBe(true);
    expect(sameBots(room.bots.brains, brains)).toBe(true);
  });

  it('brings a bot back when a human leaves', () => {
    const room = new Room(smallConfig());
    const world = room.world;
    const a = join(room, 'A');
    const b = join(room, 'B');
    const before = [...room.bots.brains];
    expect(before).toHaveLength(4);

    room.disconnect(a.client);
    expect(room.bots.brains).toHaveLength(5);
    const fresh = room.bots.brains.filter((x) => !before.includes(x));
    expect(fresh).toHaveLength(1);
    expect(world.getPlayer(fresh[0].playerId)?.alive).toBe(true);

    // A human that leaves from the death screen brings a bot back too.
    const me = world.getPlayer(b.client.playerId);
    if (!me) throw new Error('no player');
    killPlayer(world, me, botPlayer(world, before[0]));
    room.tick();
    expect(room.bots.brains).toHaveLength(5);
    room.disconnect(b.client);
    expect(room.bots.brains).toHaveLength(6);

    // A client that did not join changes nothing.
    const c = connect(room);
    room.disconnect(c.client);
    expect(room.bots.brains).toHaveLength(6);
    expect(room.humanCount).toBe(0);
  });

  it('has no bots when cfg.bots.count humans or more play, unless minBots keeps some', () => {
    const cfg = smallConfig();
    const room = new Room(cfg);
    for (let i = 0; i <= cfg.bots.count; i++) join(room, `H${i}`);
    expect(room.bots.brains).toHaveLength(0);
    expect(room.world.players.filter((p) => p.isBot)).toHaveLength(0);
    for (let i = 0; i < 4; i++) room.tick();
    expect(room.world.players.filter((p) => !p.isBot)).toHaveLength(cfg.bots.count + 1);

    const kept = new Room(smallConfig(), { minBots: 2 });
    for (let i = 0; i < cfg.bots.count; i++) join(kept, `H${i}`);
    expect(kept.bots.brains).toHaveLength(2);
  });
});
