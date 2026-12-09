import { describe, expect, it } from 'vitest';
import { createConfig } from '../src/core/GameConfig';
import { lifeStats, scoreLife, type LifeStats } from '../src/core/Score';
import type { World } from '../src/core/World';
import type { Player } from '../src/entities/Player';
import { deathInfo, deathStats, encodeText, type DeathInfo } from '../src/networking/Protocol';
import { CENTER, testWorld } from './helpers';

/** A player that blazes now (hot and fast). */
function blazing(world: World, mass: number, x: number, y: number): Player {
  const p = world.createPlayer('fire', true, mass, x, y);
  p.heat = 1;
  p.blazing = true;
  return p;
}

function stats(edit: Partial<LifeStats>): LifeStats {
  return { peakMass: 100, timeAlive: 0, bestRank: 0, kingTime: 0, kills: 0, bites: 0, burns: 0, crashes: 0, ringKills: 0, ringHits: 0, traps: 0, ringDamage: 0, ...edit };
}

describe('life stats', () => {
  it('counts a kill for the absorber', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 150, CENTER + 5, CENTER);
    world.step();
    expect(prey.alive).toBe(false);
    expect(big.stats.kills).toBe(1);
    expect(big.stats.bites).toBe(0);
  });

  it('counts a bite for the biter, and no kill', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 500, CENTER + 5, CENTER);
    world.step();
    expect(prey.alive).toBe(true);
    expect(big.stats.bites).toBe(1);
    expect(big.stats.kills).toBe(0);
    expect(prey.stats.bites).toBe(0);
  });

  it('a fire hit on a heavier player counts a burn and a crash', () => {
    const world = testWorld();
    const target = world.createPlayer('target', true, 2000, CENTER, CENTER);
    const p = blazing(world, 300, 0, CENTER);
    p.setPosition(CENTER - target.radius - p.radius + 1, CENTER);
    world.step();
    expect(target.burning).toBe(true);
    expect(p.stats.burns).toBe(1);
    expect(p.stats.crashes).toBe(1);
    expect(p.stats.kills).toBe(0);
    expect(target.stats.burns).toBe(0);
  });

  it('a crash that kills counts once, as a kill', () => {
    const world = testWorld();
    const fire = blazing(world, 1000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 300, CENTER + 2000, CENTER);
    prey.setPosition(CENTER + fire.radius + prey.radius, CENTER);
    world.step();
    expect(prey.alive).toBe(false);
    expect(fire.stats.kills).toBe(1);
    expect(fire.stats.crashes).toBe(0);
    expect(fire.stats.burns).toBe(0);
  });

  it('a player killed in a tick still gets the counts of that tick', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const prey = world.createPlayer('prey', true, 150, CENTER + 5, CENTER);
    // An event of the prey in the tick of its death (the rules give one only rarely).
    world.killListeners.push((victim) => {
      world.events.push({ type: 'burn', playerId: victim.id, targetId: big.id, x: CENTER, y: CENTER });
    });
    world.step();
    expect(prey.alive).toBe(false);
    expect(prey.stats.burns).toBe(1);
    expect(big.stats.kills).toBe(1);
  });

  it('the king is the player with the most points, not the heaviest', () => {
    const world = testWorld();
    const heavy = world.createPlayer('heavy', true, 3000, 1000, 1000);
    const killer = world.createPlayer('killer', true, 2000, 7000, 1000);
    killer.stats.kills = 5;
    world.step();
    expect(killer.score).toBeGreaterThan(heavy.score);
    expect(world.kingId).toBe(killer.id);
    expect(killer.stats.bestRank).toBe(1);
    expect(killer.score).toBe(scoreLife(lifeStats(killer, world.time - world.dt), world.config.score).total);
  });

  it('tracks the best rank by points and the seconds as the king', () => {
    const world = testWorld();
    const heavy = world.createPlayer('heavy', true, 3000, 1000, 1000);
    const middle = world.createPlayer('middle', true, 2000, 7000, 1000);
    const light = world.createPlayer('light', true, 1000, 1000, 7000);
    const second = Math.round(1 / world.dt);
    for (let i = 0; i < 2 * second; i++) world.step();
    expect(heavy.stats.bestRank).toBe(1);
    expect(heavy.stats.kingTime).toBeCloseTo(2, 5);
    expect(middle.stats.bestRank).toBe(2);
    expect(middle.stats.kingTime).toBe(0);
    expect(light.stats.bestRank).toBe(3);

    // Middle becomes the heaviest: it is king from the next tick on, and the
    // old king keeps its best rank.
    middle.mass = 6000;
    for (let i = 0; i < second; i++) world.step();
    expect(middle.stats.bestRank).toBe(1);
    expect(middle.stats.kingTime).toBeCloseTo(1, 5);
    expect(heavy.stats.kingTime).toBeCloseTo(2, 5);
    expect(heavy.stats.bestRank).toBe(1);
    expect(light.stats.bestRank).toBe(3);
  });

  it('a player at the start mass gets no rank and no king time', () => {
    const world = testWorld();
    const start = world.config.mass.initial;
    const a = world.createPlayer('a', true, start, 1000, 1000);
    const b = world.createPlayer('b', true, start, 7000, 7000);
    for (let i = 0; i < Math.round(1.5 / world.dt); i++) world.step();
    expect([a.stats.bestRank, b.stats.bestRank, a.stats.kingTime, b.stats.kingTime]).toEqual([0, 0, 0, 0]);
  });

  it('gives the stats of a life in whole units and tenths of a second', () => {
    const world = testWorld();
    const p = world.createPlayer('p', false, 100, CENTER, CENTER);
    p.stats.maxMass = 2345.6;
    p.stats.kingTime = 12.34;
    p.stats.kills = 2;
    expect(lifeStats(p, p.stats.spawnTime + 61.27)).toEqual(
      stats({ peakMass: 2346, timeAlive: 61.3, kingTime: 12.3, kills: 2 }),
    );
  });
});

describe('score', () => {
  // Fixed weights for the arithmetic (the game's weights can change).
  const cfg = { ...createConfig().score, perPeakMass: 0.1, rankBonus: [300, 150, 100, 50, 50], perBite: 15, perCrash: 20 };

  it('gives the most for a fireball kill, then a trap, a fireball hit, a kill, a fire hit, a bite and mass', () => {
    const game = createConfig().score;
    const total = (edit: Partial<LifeStats>): number => scoreLife(stats({ peakMass: 0, ...edit }), game).total;
    // A fireball kill is a kill too; a fireball hit and a fire hit give a crash and a burn.
    const ringKill = total({ ringKills: 1, kills: 1 });
    const ringHit = total({ ringHits: 1, crashes: 1, burns: 1 });
    const kill = total({ kills: 1 });
    const fireHit = total({ crashes: 1, burns: 1 });
    const bite = total({ bites: 1 });
    const trap = total({ traps: 1 });
    expect([ringKill, trap, ringHit, kill, fireHit, bite]).toEqual([1000, 200, 190, 100, 40, 20]);
    // Mass gives little: a 10,000 peak mass is worth a fireball hit.
    expect(total({ peakMass: 10_000 })).toBe(200);
    // Damage by a blast gives 1 point per 20 mass: more than the same mass eaten.
    expect([total({ ringDamage: 1000 }), total({ peakMass: 1000 })]).toEqual([50, 20]);
  });

  it('adds the weighted parts, rounded to whole points, the biggest first', () => {
    const score = scoreLife(stats({ peakMass: 2340, timeAlive: 152, bestRank: 2, kills: 3, bites: 4, burns: 1, crashes: 3 }), cfg);
    // 234 mass + 30 time + 150 rank + 300 kills + 60 bites + 10 burns + 60 crashes.
    expect(score.total).toBe(844);
    expect(score.parts.map((p) => [p.id, p.points])).toEqual([
      ['kills', 300],
      ['mass', 234],
      ['rank', 150],
      ['bites', 60],
      ['crashes', 60],
      ['time', 30],
      ['burns', 10],
    ]);
    expect(score.parts[0]).toEqual({ id: 'kills', label: 'Kills', value: 3, points: 300 });
    // No king time: no king part.
    expect(score.parts.some((p) => p.id === 'king')).toBe(false);
  });

  it('gives the king bonus and points per second as the king', () => {
    const score = scoreLife(stats({ peakMass: 8000, timeAlive: 300, bestRank: 1, kingTime: 120 }), cfg);
    const points = Object.fromEntries(score.parts.map((p) => [p.id, p.points]));
    expect(points).toEqual({ mass: 800, rank: 300, king: 240, time: 60 });
    expect(score.total).toBe(1400);
  });

  it('gives the rank bonus only to the top ranks', () => {
    const rank = (r: number): number => scoreLife(stats({ peakMass: 0, bestRank: r }), cfg).total;
    expect([rank(0), rank(1), rank(2), rank(3), rank(4), rank(5), rank(6)]).toEqual([0, 300, 150, 100, 50, 50, 0]);
  });

  it('uses the weights of the config', () => {
    const score = scoreLife(stats({ peakMass: 0, kills: 2 }), { ...cfg, perKill: 7 });
    expect(score.total).toBe(14);
  });

  it('a bad value gives no points', () => {
    const score = scoreLife(stats({ peakMass: Number.NaN, kills: -3, bites: Number.POSITIVE_INFINITY, bestRank: -1 }), cfg);
    expect(score.total).toBe(0);
    expect(score.parts).toEqual([]);
  });
});

describe('death message', () => {
  const cfg = createConfig().score;

  it('carries the life stats through the JSON text, and the score is the same on both sides', () => {
    const world = testWorld();
    const big = world.createPlayer('big', true, 2000, CENTER, CENTER);
    const victim = world.createPlayer('victim', false, 150, CENTER + 5, CENTER);
    victim.stats.maxMass = 1234.56;
    victim.stats.bites = 3;
    victim.stats.burns = 2;
    victim.stats.crashes = 1;
    victim.stats.bestRank = 4;
    victim.stats.kingTime = 0.05;
    world.step();
    expect(victim.alive).toBe(false);
    const info = deathInfo(world, victim, big, 'absorbed');
    const sent = JSON.parse(encodeText({ t: 'died', tick: world.tick, killerId: big.id, info })) as { info: DeathInfo };
    const received = deathStats(sent.info);
    expect(received).toEqual(info.stats);
    expect(received).toEqual(expect.objectContaining({ peakMass: 1235, bites: 3, burns: 2, crashes: 1, bestRank: 4, kingTime: 0.1 }));
    expect(scoreLife(received, cfg)).toEqual(scoreLife(lifeStats(victim, world.time - world.dt), cfg));
  });

  it('a message from a server before the score gives the stats of the older fields', () => {
    const info: DeathInfo = { killerName: 'Big', cause: 'absorbed', killerColor: 0, maxMass: 812.4, maxLevel: 0, levels: false, kills: 2, timeAlive: 95.5 };
    expect(deathStats(info)).toEqual(stats({ peakMass: 812, timeAlive: 95.5, kills: 2 }));
  });

  it('bad values in the stats count as 0', () => {
    const raw = { peakMass: 'a lot', timeAlive: -5, bestRank: 2, kingTime: null, kills: 1, bites: 1e400, burns: 3 };
    const info = { killerName: 'Big', cause: 'absorbed', killerColor: 0, maxMass: 900, maxLevel: 0, levels: false, kills: 1, timeAlive: 10, stats: raw } as unknown as DeathInfo;
    expect(deathStats(info)).toEqual(stats({ peakMass: 0, bestRank: 2, kills: 1, burns: 3 }));
  });
});
