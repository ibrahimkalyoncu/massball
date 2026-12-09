import { describe, expect, it } from 'vitest';
import { SLIME_COLORS } from '../src/core/GameConfig';
import { Kind } from '../src/entities/Entity';
import { DROPLET_TYPE, FRAGMENT_TYPE, type Neutral } from '../src/entities/Particle';
import { CENTER, testWorld } from './helpers';

describe('player colors', () => {
  it('gives each player its own color while there are enough colors', () => {
    const world = testWorld();
    const players = SLIME_COLORS.map((_, i) => world.createPlayer(`p${i}`, true, 100, 200 + i * 300, 200));
    const skins = new Set(players.map((p) => p.skin));
    expect(skins.size).toBe(SLIME_COLORS.length);
    for (const p of players) expect(p.color).toBe(SLIME_COLORS[p.skin]);
  });

  it('uses the colors the fewest players have when there are more players than colors', () => {
    const world = testWorld();
    const n = SLIME_COLORS.length * 2;
    for (let i = 0; i < n; i++) world.createPlayer(`p${i}`, true, 100, 200 + (i % 12) * 300, 200 + Math.floor(i / 12) * 300);
    const counts = new Array<number>(SLIME_COLORS.length).fill(0);
    for (const p of world.players) counts[p.skin]++;
    expect(Math.max(...counts)).toBe(2);
    expect(Math.min(...counts)).toBe(2);
  });

  it('gives boost droplets and shatter pieces the color of their player', () => {
    const world = testWorld((c) => {
      c.shatter.enabled = true;
      c.absorption.biteShare = 0;
      // Boost does not light a flame here: a flame would crash the small player.
      c.fire.boostFillTime = Infinity;
    });
    const big = world.createPlayer('big', true, 1000, CENTER, CENTER);
    const small = world.createPlayer('small', true, 300, CENTER + 3, CENTER);
    small.vx = -400;
    big.command.boost = true;
    big.command.moveX = 1;
    for (let i = 0; i < 20; i++) world.step();
    const owned = world.entities.filter(
      (e): e is Neutral =>
        e.kind === Kind.Neutral && e.ownerId === big.id && ((e as Neutral).typeIndex === FRAGMENT_TYPE || (e as Neutral).typeIndex === DROPLET_TYPE),
    );
    expect(owned.some((e) => e.typeIndex === FRAGMENT_TYPE)).toBe(true);
    expect(owned.some((e) => e.typeIndex === DROPLET_TYPE)).toBe(true);
    for (const e of owned) expect(e.color).toBe(big.color);
  });
});
