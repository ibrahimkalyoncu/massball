import { describe, expect, it } from 'vitest';
import { FeedbackPlanner, OTHER_VOLUME, type LocalView } from '../src/audio/FeedbackPlanner';
import type { GameEvent } from '../src/core/Events';
import { Kind } from '../src/entities/Entity';

const ME = 1;

function view(visible = true, id = ME): LocalView {
  return { id, mass: 1000, visible: () => visible };
}

function absorb(absorberId: number, preyId: number, preyKind: Kind, mass: number): GameEvent {
  return { type: 'absorb', absorberId, preyId, preyKind, mass, x: 0, y: 0, preyRadius: 10, preyColor: 0 };
}

describe('feedback planner', () => {
  it('plays a quiet blip for food that rises in pitch during a quick series', () => {
    const planner = new FeedbackPlanner();
    const first = planner.plan([absorb(ME, 50, Kind.Neutral, 2)], view(), 10);
    expect(first.sounds.map((s) => s.cue)).toEqual(['eat']);
    expect(first.vibrate).toBeNull();
    const p0 = first.sounds[0].pitch;
    let last = p0;
    for (let i = 1; i <= 5; i++) last = planner.plan([absorb(ME, 50 + i, Kind.Neutral, 2)], view(), 10 + i * 0.2).sounds[0].pitch;
    expect(last).toBeGreaterThan(p0 * 1.25);
    // A pause ends the series.
    const later = planner.plan([absorb(ME, 99, Kind.Neutral, 2)], view(), 20).sounds[0].pitch;
    expect(later).toBeLessThan(p0 * 1.1);
  });

  it('plays a big bite for a heavy object', () => {
    const plan = new FeedbackPlanner().plan([absorb(ME, 50, Kind.Neutral, 100)], view(), 0);
    expect(plan.sounds.map((s) => s.cue)).toEqual(['bigEat']);
  });

  it('makes many bites of one frame into one sound', () => {
    const events = Array.from({ length: 20 }, (_, i) => absorb(ME, 100 + i, Kind.Neutral, 2));
    expect(new FeedbackPlanner().plan(events, view(), 0).sounds).toHaveLength(1);
  });

  it('gulps and vibrates when the local player absorbs a player', () => {
    const plan = new FeedbackPlanner().plan([absorb(ME, 7, Kind.Player, 200)], view(), 0);
    expect(plan.sounds).toEqual([expect.objectContaining({ cue: 'gulp', volume: 1 })]);
    expect(plan.vibrate).not.toBeNull();
  });

  it('plays what other players do quietly, only on screen, and never vibrates', () => {
    const events: GameEvent[] = [absorb(3, 7, Kind.Player, 200), { type: 'fire', playerId: 3, x: 0, y: 0, on: true }];
    const seen = new FeedbackPlanner().plan(events, view(true), 0);
    expect(seen.sounds.map((s) => s.cue)).toEqual(['gulp', 'fireOn']);
    for (const s of seen.sounds) expect(s.volume).toBe(OTHER_VOLUME);
    expect(seen.vibrate).toBeNull();
    expect(new FeedbackPlanner().plan(events, view(false), 0).sounds).toHaveLength(0);
    // Other players eating food makes no sound at all.
    expect(new FeedbackPlanner().plan([absorb(3, 50, Kind.Neutral, 2)], view(true), 0).sounds).toHaveLength(0);
  });

  it('vibrates more for a hit the player takes than for a hit it gives', () => {
    const crash = (playerId: number, targetId: number): GameEvent => ({
      type: 'crash', playerId, targetId, x: 0, y: 0, nx: 1, ny: 0, mass: 50, dust: 0, killed: false, color: 0,
    });
    const given = new FeedbackPlanner().plan([crash(ME, 3)], view(), 0).vibrate;
    const taken = new FeedbackPlanner().plan([crash(3, ME)], view(), 0).vibrate;
    expect(typeof given).toBe('number');
    expect(typeof taken).toBe('number');
    expect(taken as number).toBeGreaterThan(given as number);
  });

  it('keeps the longest vibration of a frame', () => {
    const events: GameEvent[] = [
      { type: 'repulse', playerId: ME, x: 0, y: 0, radius: 100 },
      { type: 'compress', playerId: ME, level: 2, x: 0, y: 0, radius: 30 },
    ];
    const plan = new FeedbackPlanner().plan(events, view(), 0);
    expect(plan.sounds.map((s) => s.cue)).toEqual(['push', 'levelUp']);
    expect(Array.isArray(plan.vibrate)).toBe(true);
  });

  it('plays the death sound and vibration', () => {
    const plan = new FeedbackPlanner().death();
    expect(plan.sounds.map((s) => s.cue)).toEqual(['death']);
    expect(plan.vibrate).not.toBeNull();
  });

  it('ticks for each number of a fireball countdown and booms at its blast', () => {
    const tick = (left: number, playerId: number, trapped: number[]): GameEvent => ({
      type: 'fireball', id: 1, playerId, x: 0, y: 0, radius: 100, reach: 250, left, trapped,
    });
    const planner = new FeedbackPlanner();
    // Trapped: every number is loud, vibrates, and is a little higher than the one before.
    const three = planner.plan([tick(3, 3, [ME])], view(), 0);
    expect(three.sounds).toEqual([expect.objectContaining({ cue: 'fuseTick', volume: 1 })]);
    expect(three.vibrate).not.toBeNull();
    const pitch3 = three.sounds[0].pitch;
    const one = planner.plan([tick(1, 3, [ME])], view(), 2);
    expect(one.sounds[0].pitch).toBeGreaterThan(pitch3);
    // Another player's fireball on the screen: quiet, no vibration.
    const other = planner.plan([tick(2, 3, [4])], view(), 1);
    expect(other.sounds).toEqual([expect.objectContaining({ cue: 'fuseTick', volume: OTHER_VOLUME })]);
    expect(other.vibrate).toBeNull();
    const blast: GameEvent = { type: 'fireballBlast', id: 1, playerId: ME, x: 0, y: 0, radius: 100, reach: 250, hits: 1, kills: 0 };
    const boom = planner.plan([blast], view(), 3);
    expect(boom.sounds).toEqual([expect.objectContaining({ cue: 'blast', volume: 1 })]);
    expect(boom.vibrate).not.toBeNull();
  });

  it('plays nothing for the local player when there is none', () => {
    const plan = new FeedbackPlanner().plan([absorb(-1, 50, Kind.Neutral, 2)], view(true, -1), 0);
    expect(plan.sounds).toHaveLength(0);
  });
});
