import { describe, expect, it } from 'vitest';
import { useRepulsion } from '../src/systems/CombatSystem';
import { addNeutral, CENTER, testWorld } from './helpers';

describe('repulsion', () => {
  it('pushes nearby bodies away, protects the player and starts the cooldown', () => {
    const world = testWorld();
    const p = world.createPlayer('p', true, 300, CENTER, CENTER);
    const n = addNeutral(world, CENTER + 80, CENTER, 10);
    const big = world.createPlayer('big', true, 3000, CENTER - 120, CENTER);
    world.flush();
    world.hash.build(world.entities);
    expect(useRepulsion(world, p)).toBe(true);
    expect(n.vx).toBeGreaterThan(0);
    expect(big.vx).toBeLessThan(0);
    // Recoil from the heavier body pushes the player away from it.
    expect(p.vx).toBeGreaterThan(0);
    expect(p.absorbProtected).toBe(true);
    expect(p.repulseCooldown).toBe(world.config.repulsion.cooldown);
    expect(useRepulsion(world, p)).toBe(false);
  });

  it('protects against absorption while active', () => {
    const world = testWorld();
    world.createPlayer('big', true, 3000, CENTER, CENTER);
    const p = world.createPlayer('p', true, 200, CENTER + 5, CENTER);
    p.repulseProtection = 1;
    world.step();
    expect(p.alive).toBe(true);
  });
});
