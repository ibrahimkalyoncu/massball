import { describe, expect, it } from 'vitest';
import { BotManager, type BotBrain } from '../src/ai/BotController';
import { BOT_STYLES, pickStyle, type BotStyleId } from '../src/ai/BotStyles';
import type { World } from '../src/core/World';
import type { Player } from '../src/entities/Player';
import { formFireball } from '../src/systems/FlameRingSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

/** A world with one bot of `style` at the center, with `mass`. */
function oneBot(style: BotStyleId, mass: number, seed = 1): { world: World; bots: BotManager; brain: BotBrain; p: Player } {
  const world = testWorld((c) => {
    c.world.seed = seed;
    c.bots.styles = { [style]: 1 };
  });
  const bots = new BotManager(world);
  bots.spawnBots(1);
  const brain = bots.brains[0];
  const p = world.getPlayer(brain.playerId)!;
  p.mass = mass;
  p.x = CENTER;
  p.y = CENTER;
  p.spawnProtection = 0;
  return { world, bots, brain, p };
}

/**
 * A pyro 800 units from a heavy player that moves at `input` (its direction
 * turns slowly), for up to 15 s. Returns whether the pyro flew a flame ring,
 * whether its fireball trapped the heavy player, and whether the pyro set it
 * on fire by a touch before any ring.
 */
function pyroRing(seed: number, input: number): { ring: boolean; hit: boolean; burned: boolean } {
  const { world, bots, p } = oneBot('pyro', 300, seed);
  p.x = CENTER - 800;
  const big = world.createPlayer('Big', false, 3000, CENTER, CENTER);
  big.spawnProtection = 0;
  let burned = false;
  for (let i = 0; i < 15 / world.dt; i++) {
    big.command.moveX = Math.cos(i * 0.01) * input;
    big.command.moveY = Math.sin(i * 0.01) * input;
    bots.update(world.dt);
    world.step();
    for (const e of world.drainEvents()) {
      if (e.type === 'burn' && e.playerId === p.id && e.targetId === big.id) burned = true;
      if (e.type === 'fireball' && e.playerId === p.id) return { ring: true, hit: e.trapped.includes(big.id), burned };
    }
  }
  return { ring: false, hit: false, burned };
}

describe('bot styles', () => {
  it('mixes the styles by their shares and gives every bot its own name', () => {
    const world = testWorld();
    const bots = new BotManager(world);
    bots.spawnBots(16);
    const counts: Partial<Record<BotStyleId, number>> = {};
    for (const b of bots.brains) counts[b.style.id] = (counts[b.style.id] ?? 0) + 1;
    expect(counts).toEqual({ newbie: 4, grazer: 3, hunter: 3, pyro: 2, scavenger: 2, pro: 2 });
    const names = bots.brains.map((b) => b.name);
    expect(new Set(names).size).toBe(16);
    for (const b of bots.brains) expect(b.style.names).toContain(b.name);
    // The level comes from the style.
    for (const b of bots.brains) {
      expect(b.personality.skill).toBeGreaterThanOrEqual(b.style.skill[0]);
      expect(b.personality.skill).toBeLessThanOrEqual(b.style.skill[1]);
    }
    const newbie = bots.brains.find((b) => b.style.id === 'newbie')!;
    const pro = bots.brains.find((b) => b.style.id === 'pro')!;
    expect(pro.personality.skill).toBeGreaterThan(newbie.personality.skill + 0.5);
  });

  it('adds a number to a name when all names of a style are taken', () => {
    const world = testWorld((c) => (c.bots.styles = { pyro: 1 }));
    const bots = new BotManager(world);
    const n = BOT_STYLES.pyro.names.length + 2;
    bots.spawnBots(n);
    const names = bots.brains.map((b) => b.name);
    expect(new Set(names).size).toBe(n);
    expect(names.filter((name) => / 2$/.test(name))).toHaveLength(2);
  });

  it('picks the style that is furthest below its share', () => {
    expect(pickStyle({ hunter: 1, grazer: 1 }, { hunter: 1 })).toBe('grazer');
    expect(pickStyle({ hunter: 3, grazer: 1 }, { hunter: 1, grazer: 1 })).toBe('hunter');
    expect(pickStyle({}, {})).toBe('classic');
  });

  it('a hunter goes for a small player, a grazer for the food', () => {
    for (const style of ['hunter', 'grazer'] as const) {
      const { world, bots, p } = oneBot(style, 400);
      const small = world.createPlayer('Small', false, 100, CENTER + 350, CENTER);
      small.spawnProtection = 0;
      addNeutral(world, CENTER, CENTER - 120, 10);
      world.step();
      bots.update(world.dt);
      if (style === 'hunter') expect(p.command.moveX).toBeGreaterThan(0.7);
      else expect(p.command.moveY).toBeLessThan(-0.7);
    }
  });

  it('a scavenger goes for the leftovers of another player', () => {
    for (const style of ['scavenger', 'hunter'] as const) {
      const { world, bots, p } = oneBot(style, 300);
      const other = world.createPlayer('Other', false, 300, CENTER + 3000, CENTER + 3000);
      addNeutral(world, CENTER + 200, CENTER, 5);
      world.spawnDroplet(CENTER - 300, CENTER, 0, 0, 5, other.id, 0, other.color);
      world.step();
      bots.update(world.dt);
      if (style === 'scavenger') expect(p.command.moveX).toBeLessThan(-0.7);
      else expect(p.command.moveX).toBeGreaterThan(0.7);
    }
  });

  it('a newbie daydreams now and then, a pro never', () => {
    for (const style of ['newbie', 'pro'] as const) {
      const { world, bots, brain } = oneBot(style, 200);
      for (let k = 0; k < 40; k++) addNeutral(world, CENTER + ((k * 397) % 1600) - 800, CENTER + ((k * 211) % 1600) - 800, 10);
      let dreamt = 0;
      for (let i = 0; i < 60 / world.dt; i++) {
        bots.update(world.dt);
        world.step();
        if (brain.dreaming) dreamt += world.dt;
      }
      if (style === 'newbie') expect(dreamt).toBeGreaterThan(2);
      else expect(dreamt).toBe(0);
    }
  });

  it('a pyro flies a flame ring around a bigger player', () => {
    let still = 0;
    for (let seed = 1; seed <= 10; seed++) if (pyroRing(seed, 0).hit) still++;
    // Boost lights the flame at once, so the trail starts on the way in: now and then a loop closes early.
    expect(still).toBeGreaterThanOrEqual(8);
    // A moving target: the ring goes around the place where it will be.
    let moving = 0;
    for (let seed = 1; seed <= 20; seed++) if (pyroRing(seed, 0.5).hit) moving++;
    expect(moving).toBeGreaterThanOrEqual(6);
  });

  it('a pyro rams a target that is too fast for a ring', () => {
    let burned = 0;
    for (let seed = 1; seed <= 10; seed++) if (pyroRing(seed, 1).burned) burned++;
    expect(burned).toBeGreaterThanOrEqual(9);
  });

  it('a bot keeps out of the blast of a fireball', () => {
    const { world, bots, p } = oneBot('grazer', 400);
    const owner = world.createPlayer('Owner', false, 300, CENTER + 2500, CENTER);
    // The fireball is to the right; the bot is in the reach of its blast, but not trapped.
    const b = formFireball(world, owner, square(CENTER + 150, CENTER, 60));
    expect(b.trapped).toEqual([]);
    expect(150).toBeLessThan(b.reach);
    world.step();
    bots.update(world.dt);
    expect(p.command.moveX).toBeLessThan(-0.5);
  });

  it('nothing saves a trapped bot: even a pro loses its share at the blast', () => {
    for (let seed = 1; seed <= 5; seed++) {
      const { world, bots, p } = oneBot('pro', 1000, seed);
      const owner = world.createPlayer('Owner', false, 300, CENTER + 2500, CENTER);
      formFireball(world, owner, square(CENTER, CENTER, 200));
      for (let i = 0; i < Math.round((world.config.fire.ring.fuse + 0.2) / world.dt); i++) {
        bots.update(world.dt);
        world.step();
      }
      // The blast takes at least a quarter.
      expect(p.mass).toBeLessThan(850);
    }
  });
});

/** A square loop around (x, y) with half-size h. */
function square(x: number, y: number, h: number): number[] {
  return [x - h, y - h, x + h, y - h, x + h, y + h, x - h, y + h];
}
