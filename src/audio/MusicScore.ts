/**
 * The background music as data: four original 8-bar songs that the game
 * plays in a loop of 4 parts (32 bars, about a minute). Each part adds to
 * the one before, so the loop does not get dull:
 *
 * - part 0: pads, bass, bells and hi-hat (calm intro)
 * - part 1: + kick and clap
 * - part 2: + the lead melody
 * - part 3: a fuller beat, faster bells
 *
 * Music.ts turns these events into sound. This file has no audio code, so
 * the tests can check the songs.
 */

export type SongId = 'arcade' | 'bouncy' | 'space' | 'lofi';
/** The Music switch: a song, or no music. */
export type MusicChoice = SongId | 'off';

export type Instrument = 'pad' | 'bass' | 'bell' | 'lead' | 'kick' | 'clap' | 'hat';

/** One note (or drum hit) that starts at a step. */
export interface MusicEvent {
  instrument: Instrument;
  /** MIDI note number (60 = middle C). 0 for drums. */
  midi: number;
  /** Length in steps (sixteenth notes). */
  steps: number;
  /** 0..1 */
  velocity: number;
}

/** A chord: bass root (octave 2) and four chord tones, low to high. */
type Chord = readonly [root: number, tones: readonly [number, number, number, number]];
/** A melody note: step in the bar, MIDI note, length in steps. */
type Note = readonly [step: number, midi: number, steps: number];
/** 16 characters, one per step: x = hit, o = soft hit, . = rest. */
interface DrumPattern {
  kick?: string;
  clap?: string;
  hat?: string;
}

/** How the instruments of a song sound (gains are before the music volume). */
export interface SongSound {
  pad: { wave: OscillatorType; gain: number; attack: number; sustain: number; decay: number; release: number; cutoff: number };
  bass: { wave: OscillatorType; gain: number; /** Start pitch over the note (1 = none): a small "boing". */ blip: number; /** Level of the octave above, for phone speakers. */ octave: number };
  bell: { wave: OscillatorType; gain: number; decay: number } | null;
  lead: { wave: OscillatorType; gain: number; cutoff: number; attack: number; /** Vibrato depth in cents. */ vibrato: number };
  kick: number;
  clap: number;
  /** A snare (body tone and this band of noise, Hz) in place of the clap. */
  snare?: number;
  hat: number;
  /** Echo of the bells and the lead. */
  delay: { wet: number; feedback: number; steps: number };
}

export interface Song {
  id: SongId;
  /** Name on the Music switch. */
  name: string;
  bpm: number;
  /** Delay of the off-beat eighth notes, in steps (0 = straight). */
  swing: number;
  /** One chord per bar. */
  chords: readonly Chord[];
  /** Pad (chord) hits per bar: step and length in steps. */
  pad: readonly (readonly [step: number, steps: number])[];
  /** The bass of every bar: step → interval above the root, length in steps, velocity. */
  bass: Readonly<Record<number, readonly [interval: number, steps: number, velocity: number]>>;
  /** Bells over the chord: eighth notes (or sixteenths in part 3), two octaves up. */
  bell: { every: number; fast: number; octave: number; order: readonly number[] } | null;
  /** The lead melody, one list per bar (parts 2 and 3). */
  melody: readonly (readonly Note[])[];
  drums: Readonly<Record<'intro' | 'groove' | 'melody' | 'full', DrumPattern>>;
  /** A clap roll at the end of each part. */
  roll: boolean;
  /** Vinyl hiss and crackle. */
  vinyl: boolean;
  sound: SongSound;
}

export const STEPS_PER_BAR = 16;
export const BARS = 8;
export const PARTS = 4;
export const LOOP_STEPS = STEPS_PER_BAR * BARS * PARTS;
const PART_NAMES = ['intro', 'groove', 'melody', 'full'] as const;

/** Length of one step (a sixteenth note) of `song` in seconds. */
export function stepSeconds(song: Song): number {
  return 60 / song.bpm / 4;
}

const ARCADE: Song = {
  id: 'arcade',
  name: 'Arcade',
  bpm: 132,
  swing: 0,
  // Am F C G | Am F G E (A minor, E major leads back to Am).
  chords: [
    [45, [57, 60, 64, 69]],
    [41, [53, 57, 60, 65]],
    [36, [55, 60, 64, 67]],
    [43, [55, 59, 62, 67]],
    [45, [57, 60, 64, 69]],
    [41, [53, 57, 60, 65]],
    [43, [55, 59, 62, 67]],
    [40, [52, 56, 59, 64]],
  ],
  pad: [[0, 16]],
  bass: { 0: [0, 2, 1], 2: [12, 2, 0.7], 4: [0, 2, 0.9], 6: [12, 2, 0.7], 8: [0, 2, 1], 10: [12, 2, 0.7], 12: [7, 2, 0.9], 14: [12, 2, 0.7] },
  bell: { every: 2, fast: 1, octave: 12, order: [0, 1, 2, 3, 2, 1, 0, 1] },
  melody: [
    [[0, 76, 2], [2, 76, 2], [4, 81, 4], [8, 79, 2], [10, 76, 2], [12, 72, 4]],
    [[0, 77, 2], [2, 77, 2], [4, 81, 4], [8, 79, 2], [10, 77, 2], [12, 76, 4]],
    [[0, 79, 2], [2, 76, 2], [4, 72, 2], [6, 76, 2], [8, 79, 4], [12, 84, 4]],
    [[0, 83, 6], [6, 81, 2], [8, 79, 8]],
    [[0, 81, 2], [2, 76, 2], [4, 81, 2], [6, 83, 2], [8, 84, 4], [12, 83, 4]],
    [[0, 81, 4], [4, 77, 4], [8, 72, 4], [12, 77, 4]],
    [[0, 79, 4], [4, 74, 4], [8, 79, 2], [10, 81, 2], [12, 83, 4]],
    [[0, 80, 6], [6, 83, 2], [8, 76, 8]],
  ],
  drums: {
    intro: { kick: 'x.......x.......', hat: '..x...x...x...x.' },
    groove: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.' },
    melody: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.' },
    full: { kick: 'x...x...x...x...', clap: '....x.......x..o', hat: 'ooxoooxoooxoooxo' },
  },
  roll: true,
  vinyl: false,
  sound: {
    pad: { wave: 'sawtooth', gain: 0.012, attack: 0.05, sustain: 0.5, decay: 0.6, release: 0.2, cutoff: 1500 },
    bass: { wave: 'square', gain: 0.07, blip: 1, octave: 0.25 },
    bell: { wave: 'triangle', gain: 0.03, decay: 0.15 },
    lead: { wave: 'square', gain: 0.04, cutoff: 2600, attack: 0.005, vibrato: 6 },
    kick: 0.4,
    clap: 0.09,
    hat: 0.03,
    delay: { wet: 0.15, feedback: 0.25, steps: 3 },
  },
};

const BOUNCY: Song = {
  id: 'bouncy',
  name: 'Bouncy',
  bpm: 108,
  swing: 0,
  // Fmaj7 G Em7 Am7 | Dm7 G7 Cmaj7 Cadd9 (C major; C back to Fmaj7 closes the loop).
  chords: [
    [41, [53, 57, 60, 64]],
    [43, [55, 59, 62, 67]],
    [40, [52, 55, 59, 62]],
    [45, [57, 60, 64, 67]],
    [38, [50, 53, 57, 60]],
    [43, [53, 55, 59, 62]],
    [36, [48, 52, 55, 59]],
    [36, [52, 55, 60, 62]],
  ],
  pad: [[0, 16]],
  bass: { 0: [0, 3, 1], 3: [0, 2, 0.7], 6: [12, 2, 0.8], 8: [0, 3, 0.9], 11: [7, 2, 0.7], 14: [12, 2, 0.6] },
  bell: { every: 2, fast: 1, octave: 24, order: [0, 1, 2, 3, 2, 1, 2, 3] },
  melody: [
    [[0, 69, 2], [2, 72, 2], [4, 76, 4], [8, 74, 2], [10, 72, 2], [12, 69, 4]],
    [[0, 71, 2], [2, 74, 2], [4, 79, 6], [10, 76, 2], [12, 74, 4]],
    [[0, 67, 2], [2, 71, 2], [4, 76, 4], [8, 74, 2], [10, 71, 2], [12, 67, 2], [14, 69, 2]],
    [[0, 72, 6], [6, 71, 2], [8, 69, 8]],
    [[0, 77, 2], [2, 76, 2], [4, 74, 2], [6, 72, 2], [8, 69, 4], [12, 72, 4]],
    [[0, 74, 3], [3, 71, 3], [6, 67, 2], [8, 71, 2], [10, 74, 2], [12, 77, 4]],
    [[0, 76, 4], [4, 79, 4], [8, 76, 2], [10, 74, 2], [12, 72, 4]],
    [[0, 72, 10], [12, 64, 2], [14, 67, 2]],
  ],
  drums: {
    intro: { hat: '..x...x...x...x.' },
    groove: { kick: 'x.......x.......', clap: '....x.......x...', hat: '..x...x...x...x.' },
    melody: { kick: 'x.......x.x.....', clap: '....x.......x...', hat: '..x...x...x...x.' },
    full: { kick: 'x.......x.x.....', clap: '....x.......x...', hat: '.oxo.oxo.oxo.oxo' },
  },
  roll: true,
  vinyl: false,
  sound: {
    pad: { wave: 'triangle', gain: 0.022, attack: 0.25, sustain: 0.7, decay: 1, release: 0.3, cutoff: 1400 },
    bass: { wave: 'triangle', gain: 0.16, blip: 1.05, octave: 0.3 },
    bell: { wave: 'sine', gain: 0.035, decay: 0.35 },
    lead: { wave: 'square', gain: 0.04, cutoff: 1900, attack: 0.01, vibrato: 8 },
    kick: 0.35,
    clap: 0.08,
    hat: 0.03,
    delay: { wet: 0.25, feedback: 0.3, steps: 3 },
  },
};

const SPACE: Song = {
  id: 'space',
  name: 'Space',
  bpm: 80,
  swing: 0,
  // Dm9 Bbmaj7 Fmaj7 Cadd9 | Dm9 Bbmaj7 Gm9 A7sus4 (D minor).
  chords: [
    [38, [53, 57, 60, 64]],
    [46, [50, 53, 57, 62]],
    [41, [52, 57, 60, 65]],
    [36, [52, 55, 60, 62]],
    [38, [53, 57, 60, 64]],
    [46, [50, 53, 57, 62]],
    [43, [53, 57, 58, 62]],
    [45, [50, 55, 57, 64]],
  ],
  pad: [[0, 16]],
  bass: { 0: [0, 10, 1], 10: [7, 2, 0.6], 12: [12, 4, 0.7] },
  bell: { every: 2, fast: 2, octave: 24, order: [0, 2, 1, 3, 2, 0, 3, 1] },
  melody: [
    [[0, 74, 6], [6, 76, 2], [8, 77, 8]],
    [[0, 81, 8], [8, 77, 4], [12, 74, 4]],
    [[0, 72, 6], [6, 74, 2], [8, 76, 8]],
    [[0, 79, 12], [12, 76, 4]],
    [[0, 74, 6], [6, 76, 2], [8, 77, 4], [12, 81, 4]],
    [[0, 82, 8], [8, 81, 8]],
    [[0, 79, 4], [4, 77, 4], [8, 74, 8]],
    [[0, 76, 8], [8, 79, 4], [12, 76, 4]],
  ],
  drums: {
    intro: {},
    groove: { kick: 'x...............', hat: '....o.......o...' },
    melody: { kick: 'x...............', hat: '....o.......o...' },
    full: { kick: 'x.......o.......', hat: '..o.o.o...o.o.o.' },
  },
  roll: false,
  vinyl: false,
  sound: {
    pad: { wave: 'triangle', gain: 0.03, attack: 1.2, sustain: 0.9, decay: 2, release: 1.2, cutoff: 1000 },
    bass: { wave: 'sine', gain: 0.2, blip: 1, octave: 0.55 },
    bell: { wave: 'sine', gain: 0.03, decay: 1.1 },
    lead: { wave: 'sine', gain: 0.06, cutoff: 3000, attack: 0.08, vibrato: 12 },
    kick: 0.25,
    clap: 0,
    hat: 0.022,
    delay: { wet: 0.45, feedback: 0.45, steps: 3 },
  },
};

const LOFI: Song = {
  id: 'lofi',
  name: 'Lo-fi',
  bpm: 84,
  swing: 0.55,
  // Dm9 G13 Cmaj9 Am9 | Dm9 G13 Em7 A7 (C major with jazz colors).
  chords: [
    [38, [53, 57, 60, 64]],
    [43, [53, 59, 64, 69]],
    [36, [52, 55, 59, 62]],
    [45, [55, 60, 64, 71]],
    [38, [53, 57, 60, 64]],
    [43, [53, 59, 64, 69]],
    [40, [55, 59, 62, 64]],
    [45, [55, 61, 64, 69]],
  ],
  pad: [
    [0, 7],
    [10, 6],
  ],
  bass: { 0: [0, 5, 1], 6: [0, 2, 0.6], 8: [7, 4, 0.8], 14: [12, 2, 0.6] },
  bell: null,
  melody: [
    [[2, 76, 2], [4, 77, 2], [6, 81, 4], [12, 79, 4]],
    [[0, 77, 4], [4, 76, 2], [6, 74, 6], [14, 71, 2]],
    [[0, 74, 2], [2, 76, 6], [10, 79, 2], [12, 76, 4]],
    [[0, 72, 8], [10, 71, 2], [12, 72, 2], [14, 74, 2]],
    [[0, 77, 4], [4, 81, 4], [8, 84, 4], [12, 81, 4]],
    [[0, 79, 6], [6, 77, 2], [8, 76, 8]],
    [[0, 74, 4], [4, 71, 4], [8, 74, 2], [10, 76, 6]],
    [[0, 73, 8], [8, 76, 4], [12, 79, 4]],
  ],
  drums: {
    intro: { hat: 'x.o.x.o.x.o.x.o.' },
    groove: { kick: 'x......x..x.....', clap: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.' },
    melody: { kick: 'x......x..x.....', clap: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.' },
    full: { kick: 'x......x..x...o.', clap: '....x.......x...', hat: 'x.oox.o.x.oox.o.' },
  },
  roll: false,
  vinyl: true,
  sound: {
    pad: { wave: 'triangle', gain: 0.045, attack: 0.01, sustain: 0.2, decay: 0.6, release: 0.4, cutoff: 1600 },
    bass: { wave: 'sine', gain: 0.22, blip: 1, octave: 0.45 },
    bell: null,
    lead: { wave: 'triangle', gain: 0.06, cutoff: 2400, attack: 0.02, vibrato: 10 },
    kick: 0.4,
    clap: 0.07,
    snare: 1200,
    hat: 0.025,
    delay: { wet: 0.2, feedback: 0.3, steps: 3 },
  },
};

/** The songs in the order of the Music switch (Arcade is the default). */
export const SONGS: readonly Song[] = [ARCADE, BOUNCY, SPACE, LOFI];

export const MUSIC_CHOICES: readonly MusicChoice[] = [...SONGS.map((s) => s.id), 'off'];
export const DEFAULT_MUSIC: MusicChoice = 'arcade';

/** The next choice of the Music switch (after the last song: off, then the first song again). */
export function nextMusic(choice: MusicChoice): MusicChoice {
  const i = MUSIC_CHOICES.indexOf(choice);
  return MUSIC_CHOICES[(i + 1) % MUSIC_CHOICES.length];
}

/** A saved choice, or the default when it is missing or unknown. */
export function parseMusic(value: string | null): MusicChoice {
  return MUSIC_CHOICES.find((c) => c === value) ?? DEFAULT_MUSIC;
}

export function songOf(choice: MusicChoice): Song | null {
  return SONGS.find((s) => s.id === choice) ?? null;
}

/** The label of the Music switch. */
export function musicLabel(choice: MusicChoice): string {
  return songOf(choice)?.name ?? 'Off';
}

/** All the notes and drum hits of `song` that start at `step` (any integer: the song loops). */
export function eventsAt(song: Song, step: number): MusicEvent[] {
  const s = ((step % LOOP_STEPS) + LOOP_STEPS) % LOOP_STEPS;
  const part = Math.floor(s / (STEPS_PER_BAR * BARS));
  const bar = Math.floor(s / STEPS_PER_BAR) % BARS;
  const beat = s % STEPS_PER_BAR;
  const [root, tones] = song.chords[bar];
  const out: MusicEvent[] = [];

  for (const [at, steps] of song.pad) {
    if (at === beat) for (const midi of tones) out.push({ instrument: 'pad', midi, steps, velocity: 1 });
  }

  const bass = song.bass[beat];
  if (bass) out.push({ instrument: 'bass', midi: root + bass[0], steps: bass[1], velocity: bass[2] });

  const bell = song.bell;
  if (bell) {
    const every = part === 3 ? bell.fast : bell.every;
    if (beat % every === 0) {
      const tone = tones[bell.order[(beat / every) % bell.order.length]];
      out.push({ instrument: 'bell', midi: tone + bell.octave, steps: every, velocity: beat % 4 === 0 ? 1 : 0.7 });
    }
  }

  if (part >= 2) {
    for (const [at, midi, steps] of song.melody[bar]) {
      if (at === beat) out.push({ instrument: 'lead', midi, steps, velocity: 1 });
    }
  }

  const drums = song.drums[PART_NAMES[part]];
  for (const instrument of ['kick', 'clap', 'hat'] as const) {
    const hit = drums[instrument]?.[beat] ?? '.';
    if (hit !== '.') out.push({ instrument, midi: 0, steps: 1, velocity: hit === 'x' ? 1 : 0.45 });
  }
  // A short clap roll into the next part.
  if (song.roll && part >= 1 && bar === BARS - 1 && beat >= 13) {
    out.push({ instrument: 'clap', midi: 0, steps: 1, velocity: 0.35 + (beat - 13) * 0.2 });
  }
  return out;
}
