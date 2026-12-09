import type { Cue, FeedbackPlan } from './FeedbackPlanner';
import { canVibrate, vibrate } from './Haptics';
import { Music, type MusicMood } from './Music';
import { parseMusic, songOf, type MusicChoice } from './MusicScore';
import burpUrl from './burp.mp3';

// The storage keys keep the old name (Massball), like the other saved choices.
const SOUND_KEY = 'massball.sound';
const VIBRATE_KEY = 'massball.vibrate';
const MUSIC_KEY = 'massball.music';

/** The same sound plays again only after this time (s): a fast series of bites stays clear. */
const MIN_GAP: Partial<Record<Cue, number>> = { eat: 0.05, bigEat: 0.06, boost: 0.15, fireOff: 0.1 };
const DEFAULT_GAP = 0.04;
/** At most this many sounds at a time; more only make noise (and cost battery). */
const MAX_VOICES = 14;
const MASTER_VOLUME = 1.5;
/** Volume of the fire loop at full flame (before the master volume). */
const FIRE_VOLUME = 0.2;
/** Volume of the background music (after the limiter input, not through the master gain of the effects). */
const MUSIC_VOLUME = 0.75;
/** The recorded burp (burp.mp3): volume for each unit of the burp gain, and the silence at its start (s). */
const BURP_SAMPLE_GAIN = 2.6;
const BURP_SKIP = 0.045;

function load(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function save(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private mode: the choice lasts until the page closes.
  }
}

type AudioContextClass = typeof AudioContext;

/**
 * Sound effects, background music (Music.ts) and vibration. Every sound is
 * made here with the Web Audio API (oscillators and filtered noise). The only
 * audio file is the burp (burp.mp3); until it has loaded, an oscillator burps.
 *
 * Browsers start audio only after a user gesture: the first tap or key press
 * makes the audio context. Vibration: Haptics.ts (iPhone browsers cannot
 * vibrate; the native apps can).
 */
export class Sound {
  soundOn: boolean;
  vibrateOn: boolean;
  /** The song of the Music switch, or 'off'. */
  musicChoice: MusicChoice;
  readonly canVibrate: boolean;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  /** The decoded burp.mp3, or null while it loads (or when it could not load). */
  private burpBuffer: AudioBuffer | null = null;
  private readonly lastPlayed = new Map<Cue, number>();
  /** End times of the sounds that play now (audio clock). */
  private readonly voices: number[] = [];
  private hidden = false;
  /** The gain of the fire loop (made at the first flame), and the loop level now. */
  private fireGain: GainNode | null = null;
  private fireLevel = 0;
  private music: Music | null = null;

  constructor() {
    this.soundOn = load(SOUND_KEY) !== 'off';
    this.canVibrate = canVibrate();
    this.vibrateOn = this.canVibrate && load(VIBRATE_KEY) !== 'off';
    this.musicChoice = parseMusic(load(MUSIC_KEY));
    const unlock = (): void => this.unlock();
    for (const type of ['pointerdown', 'touchend', 'keydown']) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }
  }

  setSound(on: boolean): void {
    this.soundOn = on;
    save(SOUND_KEY, on ? 'on' : 'off');
    if (on) this.unlock();
    else if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => {});
  }

  setVibrate(on: boolean): void {
    this.vibrateOn = on && this.canVibrate;
    save(VIBRATE_KEY, on ? 'on' : 'off');
    if (this.vibrateOn) vibrate(25);
  }

  setMusic(choice: MusicChoice): void {
    this.musicChoice = choice;
    save(MUSIC_KEY, choice);
    this.music?.setSong(songOf(choice));
  }

  /** Every frame: schedules the next notes of the music, calmer in the menus and muffled while paused. */
  updateMusic(mood: MusicMood): void {
    const ctx = this.ctx;
    if (!ctx || !this.music || ctx.state !== 'running' || !this.soundOn || this.hidden) return;
    this.music.setMood(mood);
    this.music.update();
  }

  /** The page is hidden or shown again: the audio stops meanwhile (battery). */
  setHidden(hidden: boolean): void {
    this.hidden = hidden;
    const ctx = this.ctx;
    if (!ctx) return;
    if (hidden) void ctx.suspend().catch(() => {});
    else if (this.soundOn) void ctx.resume().catch(() => {});
  }

  play(plan: FeedbackPlan): void {
    if (plan.vibrate !== null && this.vibrateOn) vibrate(plan.vibrate);
    if (!this.soundOn || this.hidden || plan.sounds.length === 0) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const voices = this.voices;
    for (let i = voices.length - 1; i >= 0; i--) if (voices[i] <= now) voices.splice(i, 1);
    for (const s of plan.sounds) {
      if (voices.length >= MAX_VOICES) break;
      const last = this.lastPlayed.get(s.cue) ?? -Infinity;
      if (now - last < (MIN_GAP[s.cue] ?? DEFAULT_GAP)) continue;
      this.lastPlayed.set(s.cue, now);
      voices.push(now + this.voice(s.cue, now + 0.005, s.volume, s.pitch));
    }
  }

  /**
   * The flame of the local player, every frame: a roar that moves while it
   * blazes (`blaze` 0..1) and crackle while it blazes or burns (`burn` 0..1).
   * 0 for both fades the loop out.
   */
  setFire(blaze: number, burn: number, dt: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.soundOn || this.hidden) return;
    const level = Math.max(blaze, burn * 0.5);
    if (level <= 0 && this.fireLevel <= 0) return;
    const gain = this.fireGain ?? this.startFireLoop(ctx);
    if (!gain) return;
    if (level !== this.fireLevel) {
      gain.gain.setTargetAtTime(level * FIRE_VOLUME, ctx.currentTime, level > this.fireLevel ? 0.06 : 0.18);
      this.fireLevel = level;
    }
    // Crackle: random clicks, more of them in a full flame.
    const rate = 12 * blaze + 9 * burn;
    if (Math.random() < rate * dt) {
      this.crackle(ctx.currentTime + 0.01, Math.random() < 0.3 ? 2 : 1, 0.05, 0.16 * Math.max(blaze, burn), 2000 + Math.random() * 2200);
    }
  }

  /** A looped noise through a lowpass that a slow wave moves: the roar of a flame. Silent until setFire raises it. */
  private startFireLoop(ctx: AudioContext): GainNode | null {
    const master = this.master;
    const buffer = this.noiseBuffer;
    if (!master || !buffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 950;
    filter.Q.value = 0.8;
    const wave = ctx.createOscillator();
    wave.frequency.value = 3.1;
    const depth = ctx.createGain();
    depth.gain.value = 380;
    wave.connect(depth).connect(filter.frequency);
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(master);
    src.start();
    wave.start();
    this.fireGain = gain;
    return gain;
  }

  /** The first gesture makes the audio context; later gestures wake it up after the phone stopped it. */
  private unlock(): void {
    if (!this.soundOn || this.hidden) return;
    const ctx = this.ctx ?? this.createContext();
    if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => {});
  }

  private createContext(): AudioContext | null {
    const w = window as unknown as { AudioContext?: AudioContextClass; webkitAudioContext?: AudioContextClass };
    const Ctor = w.AudioContext ?? w.webkitAudioContext;
    if (!Ctor) return null;
    let ctx: AudioContext;
    try {
      ctx = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return null;
    }
    // A soft limiter: many sounds at once do not clip.
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 8;
    limiter.ratio.value = 6;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.2;
    limiter.connect(ctx.destination);
    const master = ctx.createGain();
    master.gain.value = MASTER_VOLUME;
    master.connect(limiter);
    const length = Math.floor(ctx.sampleRate);
    const noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    this.ctx = ctx;
    this.master = master;
    this.noiseBuffer = noise;
    this.music = new Music(ctx, limiter, noise, MUSIC_VOLUME);
    this.music.setSong(songOf(this.musicChoice));
    this.loadBurp(ctx);
    return ctx;
  }

  /** Starts one sound at audio time `at`; returns its length in seconds. */
  private voice(cue: Cue, at: number, v: number, p: number): number {
    switch (cue) {
      case 'eat':
        // A wet blip.
        this.tone(at, 'sine', 480 * p, 900 * p, 0.075, 0.2 * v);
        this.tone(at, 'triangle', 960 * p, 1500 * p, 0.04, 0.05 * v);
        return 0.08;
      case 'bigEat':
        this.tone(at, 'triangle', 340 * p, 130 * p, 0.16, 0.34 * v);
        this.tone(at + 0.05, 'sine', 620 * p, 940 * p, 0.09, 0.14 * v);
        return 0.17;
      case 'gulp':
        // A deep gulp, and a small chime when it is the player's own catch.
        // Each low sound has a triangle layer: phone speakers do not play the low sine.
        this.tone(at, 'sine', 200 * p, 55 * p, 0.3, 0.5 * v);
        this.tone(at, 'triangle', 330 * p, 110 * p, 0.24, 0.5 * v);
        this.noise(at, 0.2, 0.28 * v, 'lowpass', 1100 * p, 180 * p, 0.8);
        if (v > 0.5) {
          this.tone(at + 0.07, 'triangle', 880 * p, 880 * p, 0.22, 0.12 * v);
          this.tone(at + 0.14, 'triangle', 1320 * p, 1320 * p, 0.3, 0.1 * v);
          // A whole player: chew, then burp (in time with the face).
          for (let i = 2; i <= 3; i++) this.chew(at + i * 0.25 - 0.03, 0.45 * v, p);
          this.burp(at + 0.97, 0.5 * v, p);
          return 1.45;
        }
        return 0.3;
      case 'bite':
        // A wet chomp: a snap of noise and a short low gulp.
        this.noise(at, 0.07, 0.45 * v, 'bandpass', 1800 * p, 600 * p, 1.4, 0.002);
        this.tone(at + 0.03, 'sine', 240 * p, 90 * p, 0.18, 0.45 * v);
        this.tone(at + 0.03, 'triangle', 380 * p, 150 * p, 0.14, 0.4 * v);
        if (v <= 0.5) return 0.22;
        // The player's own bite: it chews (in time with the face), then burps.
        for (let i = 1; i <= 3; i++) this.chew(at + i * 0.25 - 0.03, 0.55 * v, p * (1 + (i % 2) * 0.08));
        this.burp(at + 0.97, 0.5 * v, p);
        return 1.45;
      case 'bitten':
        // Torn: a rip of noise and a falling wobble, softer than the death sound.
        this.noise(at, 0.18, 0.4 * v, 'bandpass', 2400, 500, 1.2, 0.003);
        this.tone(at, 'triangle', 520, 180, 0.3, 0.42 * v);
        this.tone(at + 0.08, 'sine', 300, 110, 0.28, 0.3 * v);
        return 0.36;
      case 'death':
        this.tone(at, 'triangle', 440, 50, 0.95, 0.5 * v);
        this.tone(at, 'sine', 220, 38, 0.95, 0.32 * v);
        this.noise(at, 0.6, 0.2 * v, 'lowpass', 1400, 90, 0.7);
        return 0.97;
      case 'boost':
        this.noise(at, 0.32, 0.6 * v, 'bandpass', 380 * p, 1700 * p, 1.1, 0.07);
        return 0.33;
      case 'fireOn':
        // A whoosh up, a low roar and a few crackles.
        this.noise(at, 0.5, 0.42 * v, 'bandpass', 280 * p, 3200 * p, 0.9, 0.09);
        this.tone(at, 'sine', 85 * p, 150 * p, 0.45, 0.22 * v, 0.05);
        this.crackle(at + 0.08, 4, 0.3, 0.16 * v, 3200 * p);
        return 0.5;
      case 'fireOff':
        this.noise(at, 0.35, 0.14 * v, 'highpass', 2600, 700, 0.7, 0.01);
        return 0.36;
      case 'burn':
        this.noise(at, 0.3, 0.34 * v, 'bandpass', 1600 * p, 550 * p, 1.8);
        this.crackle(at, 6, 0.28, 0.24 * v, 3000 * p);
        this.tone(at, 'triangle', 260 * p, 90 * p, 0.18, 0.3 * v);
        return 0.32;
      case 'crash':
        this.noise(at, 0.22, 0.5 * v, 'lowpass', 2600 * p, 280 * p, 0.9);
        this.tone(at, 'sine', 150 * p, 45 * p, 0.2, 0.4 * v);
        this.tone(at, 'triangle', 280 * p, 95 * p, 0.15, 0.5 * v);
        return 0.23;
      case 'crashKill':
        this.noise(at, 0.45, 0.6 * v, 'lowpass', 3200 * p, 140 * p, 0.9);
        this.tone(at, 'sine', 125 * p, 35 * p, 0.45, 0.5 * v);
        this.tone(at, 'triangle', 240 * p, 70 * p, 0.35, 0.55 * v);
        this.crackle(at + 0.02, 5, 0.25, 0.2 * v, 2400 * p);
        return 0.46;
      case 'flameRing':
        // The loop closes into a fireball: a suck of air and a roar of flame that swells.
        this.noise(at, 0.35, 0.36 * v, 'bandpass', 300 * p, 1800 * p, 1.1, 0.12);
        this.tone(at + 0.05, 'sine', 70 * p, 115 * p, 0.45, 0.35 * v, 0.1);
        this.tone(at + 0.05, 'triangle', 140 * p, 230 * p, 0.35, 0.25 * v, 0.08);
        this.crackle(at + 0.1, 6, 0.35, 0.16 * v, 2800 * p);
        return 0.5;
      case 'fuseTick':
        // One number of the countdown: a short dry tick.
        this.tone(at, 'square', 1250 * p, 1050 * p, 0.05, 0.1 * v, 0.001);
        this.tone(at, 'triangle', 2500 * p, 2300 * p, 0.035, 0.08 * v, 0.001);
        this.noise(at, 0.035, 0.16 * v, 'highpass', 3200 * p, 2200 * p, 0.8, 0.001);
        return 0.06;
      case 'blast':
        // The fireball explodes: a crack, a deep falling boom, a long rumble and a lot of crackle.
        this.noise(at, 0.08, 0.5 * v, 'highpass', 2600 * p, 900 * p, 0.7, 0.001);
        this.tone(at, 'sine', 95 * p, 28 * p, 0.9, 0.7 * v, 0.004);
        this.tone(at, 'triangle', 200 * p, 50 * p, 0.6, 0.6 * v);
        this.noise(at, 1.1, 0.75 * v, 'lowpass', 3000 * p, 90 * p, 0.9, 0.005);
        this.crackle(at + 0.05, 16, 0.9, 0.24 * v, 2600 * p);
        return 1.15;
      case 'shatter':
        // Glassy pings over a short crack.
        this.noise(at, 0.2, 0.26 * v, 'highpass', 4200 * p, 1800 * p, 0.8);
        this.tone(at, 'triangle', 300 * p, 110 * p, 0.15, 0.25 * v);
        for (let i = 0; i < 5; i++) {
          const f = (1800 + Math.random() * 1700) * p;
          this.tone(at + Math.random() * 0.08, 'sine', f, f * 0.97, 0.12 + Math.random() * 0.14, 0.08 * v);
        }
        return 0.32;
      case 'regroup':
        this.tone(at, 'triangle', 523 * p, 523 * p, 0.16, 0.15 * v);
        this.tone(at + 0.1, 'triangle', 784 * p, 784 * p, 0.22, 0.15 * v);
        return 0.33;
      case 'levelUp': {
        // A rising chord: C E G C, a low swell and a shimmer on top.
        const notes = [523, 659, 784, 1047];
        for (let i = 0; i < notes.length; i++) {
          this.tone(at + i * 0.07, 'triangle', notes[i] * p, notes[i] * p, 0.24, 0.2 * v);
        }
        this.tone(at, 'sine', 130 * p, 260 * p, 0.32, 0.22 * v, 0.03);
        this.tone(at + 0.21, 'sine', 2093 * p, 2093 * p, 0.55, 0.06 * v);
        return 0.77;
      }
      case 'push':
        this.tone(at, 'sine', 230 * p, 55 * p, 0.26, 0.4 * v);
        this.tone(at, 'triangle', 360 * p, 100 * p, 0.22, 0.45 * v);
        this.noise(at, 0.2, 0.25 * v, 'lowpass', 700 * p, 110 * p, 0.8);
        return 0.27;
      case 'stoneOn':
        this.tone(at, 'triangle', 300 * p, 120 * p, 0.15, 0.45 * v);
        this.noise(at, 0.1, 0.3 * v, 'lowpass', 1300 * p, 320 * p, 1);
        this.tone(at + 0.08, 'triangle', 220 * p, 90 * p, 0.13, 0.35 * v);
        return 0.22;
      case 'stoneOff':
        this.noise(at, 0.3, 0.24 * v, 'lowpass', 1600, 380, 0.8);
        this.crackle(at, 4, 0.25, 0.12 * v, 1400);
        return 0.31;
      case 'smash':
        this.noise(at, 0.18, 0.5 * v, 'lowpass', 1900 * p, 260 * p, 1);
        this.tone(at, 'triangle', 135 * p, 60 * p, 0.15, 0.35 * v);
        this.crackle(at, 3, 0.12, 0.18 * v, 2000 * p);
        return 0.19;
      case 'spawn':
        this.tone(at, 'sine', 220 * p, 660 * p, 0.18, 0.26 * v);
        this.tone(at + 0.08, 'sine', 660 * p, 990 * p, 0.12, 0.1 * v);
        return 0.21;
    }
  }

  /** An oscillator that glides from f0 to f1 and fades out over `dur`. */
  private tone(at: number, type: OscillatorType, f0: number, f1: number, dur: number, gain: number, attack = 0.005): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
    o.connect(this.envelope(at, dur, gain, attack)).connect(master);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  /** White noise through a filter that glides from f0 to f1. */
  private noise(at: number, dur: number, gain: number, type: BiquadFilterType, f0: number, f1: number, q: number, attack = 0.004): void {
    const ctx = this.ctx;
    const master = this.master;
    const buffer = this.noiseBuffer;
    if (!ctx || !master || !buffer) return;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(f0, at);
    filter.frequency.exponentialRampToValueAtTime(f1, at + dur);
    src.connect(filter).connect(this.envelope(at, dur, gain, attack)).connect(master);
    src.start(at, Math.random() * Math.max(0, buffer.duration - dur - 0.05));
    src.stop(at + dur + 0.02);
  }

  /** One wet chew: a soft squelch and a small low knock. */
  private chew(at: number, gain: number, p: number): void {
    this.noise(at, 0.06, 0.32 * gain, 'bandpass', 1300 * p, 650 * p, 2.2, 0.004);
    this.tone(at, 'sine', 260 * p, 170 * p, 0.07, 0.3 * gain);
  }

  /** Loads and decodes burp.mp3. When it fails, burp() keeps the oscillator burp. */
  private loadBurp(ctx: AudioContext): void {
    fetch(burpUrl)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`burp.mp3: ${r.status}`))))
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => {
        this.burpBuffer = buffer;
      })
      .catch(() => {});
  }

  /** A burp: the recorded one, or a buzzy low tone that rattles and falls. */
  private burp(at: number, gain: number, p: number): void {
    const ctx = this.ctx;
    const master = this.master;
    if (!ctx || !master) return;
    const sample = this.burpBuffer;
    if (sample) {
      const src = ctx.createBufferSource();
      src.buffer = sample;
      src.playbackRate.value = p;
      const level = ctx.createGain();
      level.gain.value = gain * BURP_SAMPLE_GAIN;
      src.connect(level).connect(master);
      src.start(at, BURP_SKIP);
      return;
    }
    const dur = 0.42;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(150 * p, at);
    o.frequency.exponentialRampToValueAtTime(92 * p, at + dur);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 3;
    filter.frequency.setValueAtTime(1000 * p, at);
    filter.frequency.exponentialRampToValueAtTime(420 * p, at + dur);
    // The rattle: the loudness wobbles fast.
    const rattle = ctx.createGain();
    rattle.gain.value = 0.55;
    const lfo = ctx.createOscillator();
    lfo.type = 'square';
    lfo.frequency.value = 27;
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    lfo.connect(depth).connect(rattle.gain);
    o.connect(filter).connect(rattle).connect(this.envelope(at, dur, gain, 0.03)).connect(master);
    o.start(at);
    o.stop(at + dur + 0.02);
    lfo.start(at);
    lfo.stop(at + dur + 0.02);
  }

  /** Short clicks of noise at random times: fire and broken stone. */
  private crackle(at: number, count: number, span: number, gain: number, freq: number): void {
    for (let i = 0; i < count; i++) {
      const dur = 0.012 + Math.random() * 0.018;
      this.noise(at + Math.random() * span, dur, gain * (0.5 + Math.random() * 0.5), 'highpass', freq, freq * 0.7, 0.7, 0.001);
    }
  }

  /** A gain that rises in `attack` and falls to silence at `at + dur`. */
  private envelope(at: number, dur: number, gain: number, attack: number): GainNode {
    const g = (this.ctx as AudioContext).createGain();
    const peak = Math.max(0.0002, gain);
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(peak, at + Math.min(attack, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    return g;
  }
}
