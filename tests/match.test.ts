import { describe, expect, it } from 'vitest';
import { BotManager } from '../src/ai/BotController';
import { createConfig, type GameConfig } from '../src/core/GameConfig';
import { World } from '../src/core/World';
import { periodKeys } from '../src/networking/Leaderboard';
import { encodeText, PROTOCOL_VERSION, type ServerTextMessage } from '../src/networking/Protocol';
import { Room, type Connection } from '../src/networking/Room';
import { matchLeft, nextMatch, startMatch } from '../src/systems/MatchSystem';
import { populateArena } from '../src/systems/SpawnSystem';

class TextConnection implements Connection {
  readonly texts: ServerTextMessage[] = [];
  send(data: string | ArrayBuffer): void {
    if (typeof data === 'string') this.texts.push(JSON.parse(data) as ServerTextMessage);
  }
  close(): void {}
}

function smallConfig(seconds: number): GameConfig {
  const cfg = createConfig();
  cfg.world.width = 2400;
  cfg.world.height = 2400;
  for (const t of cfg.neutrals.types) t.count = Math.round(t.count / 4);
  cfg.bots.count = 6;
  cfg.match.seconds = seconds;
  return cfg;
}

describe('match', () => {
  it('ends after match.seconds; the next match starts with an empty arena', () => {
    const cfg = smallConfig(10);
    const world = new World(cfg);
    startMatch(world);
    expect(world.matchId).toBe(1);
    expect(matchLeft(world)).toBe(10);
    world.createPlayer('a', true, 500, 1000, 1000);
    nextMatch(world);
    expect(world.players).toHaveLength(0);
    expect(world.matchId).toBe(2);
    expect(matchLeft(world)).toBe(10);
  });

  it('a bot keeps the points of its earlier lives in the match, and the next match starts at 0', () => {
    const cfg = smallConfig(60);
    const world = new World(cfg);
    startMatch(world);
    populateArena(world);
    const bots = new BotManager(world);
    bots.spawnBots(1);
    const brain = bots.brains[0];
    const first = world.getPlayer(brain.playerId);
    if (!first) throw new Error('no bot');
    first.stats.kills = 3;
    world.step();
    const points = first.score;
    expect(points).toBeGreaterThanOrEqual(300);
    // It dies: the next life starts with those points.
    const big = world.createPlayer('big', true, first.mass * 30, first.x + 1, first.y);
    first.spawnProtection = 0;
    for (let i = 0; i < 60 && first.alive; i++) {
      bots.update(world.dt);
      world.step();
    }
    expect(first.alive).toBe(false);
    world.removePlayer(big);
    for (let i = 0; i < 30 * 6 && brain.playerId < 0; i++) {
      bots.update(world.dt);
      world.step();
    }
    const second = world.getPlayer(brain.playerId);
    if (!second) throw new Error('no respawn');
    expect(second.banked).toBeGreaterThanOrEqual(points);
    expect(second.score).toBeGreaterThanOrEqual(second.banked);
    // A new match: the points start at 0.
    nextMatch(world);
    for (let i = 0; i < 30 * 8 && !world.getPlayer(brain.playerId); i++) {
      bots.update(world.dt);
      world.step();
    }
    const third = world.getPlayer(brain.playerId);
    if (!third) throw new Error('no respawn');
    expect(third.banked).toBe(0);
  });

  it('online: at the end of the match the humans get a death with cause "time", their points go to the leaderboard, and a new match starts', () => {
    const cfg = smallConfig(2);
    const added: [string, string, number][] = [];
    const room = new Room(cfg, { onPoints: (key, name, points) => added.push([key, name, points]) });
    const conn = new TextConnection();
    const client = room.connect(conn);
    if (!client) throw new Error('room full');
    room.message(client, encodeText({ t: 'hello', v: PROTOCOL_VERSION, aspect: 2 }));
    room.message(client, encodeText({ t: 'join', name: 'Halil', key: 'device-key-123' }));
    const p = room.world.getPlayer(client.playerId);
    if (!p) throw new Error('no player');
    p.stats.kills = 2;
    const first = room.world.matchId;
    for (let i = 0; i < Math.round(2.2 / room.world.dt); i++) room.tick();
    const died = conn.texts.find((t) => t.t === 'died');
    expect(died && died.t === 'died' && died.info.cause).toBe('time');
    expect(client.playerId).toBe(-1);
    expect(room.world.matchId).toBe(first + 1);
    expect(room.world.players.some((q) => !q.isBot)).toBe(false);
    expect(added).toHaveLength(1);
    expect(added[0][0]).toBe('device-key-123');
    expect(added[0][1]).toBe('Halil');
    expect(added[0][2]).toBeGreaterThanOrEqual(200);
    // The clients get the match end for the clock.
    const scores = conn.texts.filter((t) => t.t === 'scores').pop();
    expect(scores && scores.t === 'scores' && scores.match).toBe(first + 1);
    expect(scores && scores.t === 'scores' && scores.end).toBeCloseTo(room.world.matchEndsAt, 6);
  });

  it('online: a new life in the same match starts with the points of the earlier lives', () => {
    const cfg = smallConfig(600);
    const room = new Room(cfg);
    const conn = new TextConnection();
    const client = room.connect(conn);
    if (!client) throw new Error('room full');
    room.message(client, encodeText({ t: 'hello', v: PROTOCOL_VERSION, aspect: 2 }));
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    const p = room.world.getPlayer(client.playerId);
    if (!p) throw new Error('no player');
    p.stats.kills = 1;
    p.spawnProtection = 0;
    room.world.createPlayer('Big', true, p.mass * 30, p.x + 1, p.y);
    for (let i = 0; i < 60 && client.playerId >= 0; i++) room.tick();
    expect(client.playerId).toBe(-1);
    expect(client.matchPoints).toBeGreaterThanOrEqual(100);
    room.message(client, encodeText({ t: 'join', name: 'A' }));
    const again = room.world.getPlayer(client.playerId);
    expect(again?.banked).toBe(client.matchPoints);
  });
});

describe('leaderboard periods', () => {
  it('names the ISO week, the month and the year in UTC', () => {
    expect(periodKeys(new Date(Date.UTC(2026, 11, 9, 12)))).toEqual({ week: 'w2026-50', month: 'm2026-12', year: 'y2026', all: 'all' });
    // 1 Jan 2027 is a Friday: it is in week 53 of 2026.
    expect(periodKeys(new Date(Date.UTC(2027, 0, 1))).week).toBe('w2026-53');
    // Monday 4 Jan 2027 starts week 1 of 2027.
    expect(periodKeys(new Date(Date.UTC(2027, 0, 4))).week).toBe('w2027-01');
  });
});
