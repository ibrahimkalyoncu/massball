import { describe, expect, it } from 'vitest';
import {
  BARS,
  DEFAULT_MUSIC,
  eventsAt,
  LOOP_STEPS,
  MUSIC_CHOICES,
  musicLabel,
  nextMusic,
  parseMusic,
  songOf,
  SONGS,
  STEPS_PER_BAR,
} from '../src/audio/MusicScore';

describe('music switch', () => {
  it('starts with Arcade, then Bouncy, and goes to off after the last song', () => {
    expect(DEFAULT_MUSIC).toBe('arcade');
    expect(MUSIC_CHOICES).toEqual(['arcade', 'bouncy', 'space', 'lofi', 'off']);
    expect(nextMusic('arcade')).toBe('bouncy');
    expect(nextMusic('lofi')).toBe('off');
    expect(nextMusic('off')).toBe('arcade');
  });

  it('reads a saved choice and falls back to the default', () => {
    expect(parseMusic('space')).toBe('space');
    expect(parseMusic('off')).toBe('off');
    expect(parseMusic(null)).toBe('arcade');
    expect(parseMusic('rock')).toBe('arcade');
  });

  it('has a song and a label for every choice', () => {
    expect(songOf('off')).toBeNull();
    expect(musicLabel('off')).toBe('Off');
    for (const song of SONGS) {
      expect(songOf(song.id)).toBe(song);
      expect(musicLabel(song.id)).toBe(song.name);
    }
  });
});

describe('songs', () => {
  for (const song of SONGS) {
    describe(song.name, () => {
      it('has a chord and a melody for each bar, and melody notes stay in their bar', () => {
        expect(song.chords).toHaveLength(BARS);
        expect(song.melody).toHaveLength(BARS);
        for (const bar of song.melody) {
          for (const [step, , steps] of bar) {
            expect(step).toBeGreaterThanOrEqual(0);
            expect(step + steps).toBeLessThanOrEqual(STEPS_PER_BAR);
          }
        }
      });

      it('has 16 steps in every drum pattern', () => {
        for (const part of Object.values(song.drums)) {
          for (const pattern of Object.values(part)) expect(pattern).toMatch(/^[xo.]{16}$/);
        }
      });

      it('makes valid notes over the whole loop, and the loop repeats', () => {
        for (let step = 0; step < LOOP_STEPS; step++) {
          for (const e of eventsAt(song, step)) {
            expect(Number.isFinite(e.midi)).toBe(true);
            expect(e.steps).toBeGreaterThan(0);
            expect(e.velocity).toBeGreaterThan(0);
            expect(e.velocity).toBeLessThanOrEqual(1);
          }
        }
        expect(eventsAt(song, LOOP_STEPS + 5)).toEqual(eventsAt(song, 5));
      });

      it('plays the melody only from the third part', () => {
        const partSteps = STEPS_PER_BAR * BARS;
        const leads = (from: number): number => {
          let n = 0;
          for (let step = from; step < from + partSteps; step++) {
            n += eventsAt(song, step).filter((e) => e.instrument === 'lead').length;
          }
          return n;
        };
        expect(leads(0)).toBe(0);
        expect(leads(partSteps)).toBe(0);
        expect(leads(partSteps * 2)).toBeGreaterThan(0);
        expect(leads(partSteps * 3)).toBeGreaterThan(0);
      });
    });
  }
});
