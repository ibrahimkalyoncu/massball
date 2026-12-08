import { eventsAt, LOOP_STEPS, STEPS_PER_BAR, stepSeconds, type MusicEvent, type Song } from './MusicScore';

/** Where the player is: the music is calmer in the menus and muffled in the pause menu. */
export type MusicMood = 'menu' | 'play' | 'paused';

/** Notes are scheduled this far ahead (s): a slow frame does not make a gap. */
const LOOKAHEAD = 0.3;
const MOOD_VOLUME: Record<MusicMood, number> = { menu: 0.85, play: 1, paused: 0.55 };
/** Low-pass cutoff (Hz): open while playing, muffled in the pause menu. */
const MOOD_CUTOFF: Record<MusicMood, number> = { menu: 18000, play: 18000, paused: 700 };
/** Time constant of a fade out when the song changes or stops (s). */
const FADE = 0.15;

/** A song that plays. Each has its own bus, so a new song can start while the old one fades out. */
interface Playing {
  song: Song;
  bus: GainNode;
  /** Into the echo (bells and lead). */
  send: GainNode;
  hiss: AudioBufferSourceNode | null;
  step: number;
  nextTime: number;
}

/**
 * The background music: plays a song of MusicScore.ts with oscillators and
 * filtered noise (no audio files). Call update() every frame: it schedules
 * the notes of the next moments on the audio clock.
 */
export class Music {
  private readonly out: GainNode;
  private readonly filter: BiquadFilterNode;
  private playing: Playing | null = null;
  private mood: MusicMood | null = null;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    private readonly noiseBuffer: AudioBuffer,
    private readonly volume: number,
  ) {
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = MOOD_CUTOFF.menu;
    this.filter.Q.value = 0.7;
    this.out = ctx.createGain();
    this.out.gain.value = volume * MOOD_VOLUME.menu;
    this.filter.connect(this.out).connect(destination);
  }

  /** The song to play, or null for no music. A new song starts at its intro. */
  setSong(song: Song | null): void {
    if ((this.playing?.song ?? null) === song) return;
    this.fadeOut();
    if (song) this.playing = this.start(song);
  }

  setMood(mood: MusicMood): void {
    if (mood === this.mood) return;
    this.mood = mood;
    const now = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(this.volume * MOOD_VOLUME[mood], now, 0.15);
    this.filter.frequency.setTargetAtTime(MOOD_CUTOFF[mood], now, 0.12);
  }

  /** Schedules the notes up to LOOKAHEAD from now. */
  update(): void {
    const p = this.playing;
    if (!p) return;
    const now = this.ctx.currentTime;
    // After a stop (hidden page, sound off) or a long frame: go on from now, without a burst of late notes.
    if (p.nextTime < now) p.nextTime = now + 0.05;
    const step = stepSeconds(p.song);
    while (p.nextTime < now + LOOKAHEAD) {
      const beat = p.step % STEPS_PER_BAR;
      const at = p.nextTime + (beat % 4 === 2 ? p.song.swing * step : 0);
      for (const e of eventsAt(p.song, p.step)) this.voice(p, e, at);
      if (p.song.vinyl && Math.random() < 0.3) {
        this.noise(p.bus, at + Math.random() * step, 0.004, 0.015 + Math.random() * 0.02, 'highpass', 2500, 0.7);
      }
      p.nextTime += step;
      p.step = (p.step + 1) % LOOP_STEPS;
    }
  }

  private start(song: Song): Playing {
    const ctx = this.ctx;
    const bus = ctx.createGain();
    bus.connect(this.filter);
    const d = song.sound.delay;
    const delay = ctx.createDelay(2);
    const feedback = ctx.createGain();
    const wet = ctx.createGain();
    delay.delayTime.value = d.steps * stepSeconds(song);
    feedback.gain.value = d.feedback;
    wet.gain.value = d.wet;
    const send = ctx.createGain();
    send.connect(delay);
    delay.connect(feedback).connect(delay);
    delay.connect(wet).connect(bus);
    let hiss: AudioBufferSourceNode | null = null;
    if (song.vinyl) {
      hiss = ctx.createBufferSource();
      hiss.buffer = this.noiseBuffer;
      hiss.loop = true;
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = 4500;
      band.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.value = 0.006;
      hiss.connect(band).connect(g).connect(bus);
      hiss.start();
    }
    return { song, bus, send, hiss, step: 0, nextTime: ctx.currentTime + 0.08 };
  }

  private fadeOut(): void {
    const p = this.playing;
    if (!p) return;
    this.playing = null;
    p.bus.gain.setTargetAtTime(0, this.ctx.currentTime, FADE);
    setTimeout(() => {
      p.hiss?.stop();
      p.bus.disconnect();
      p.send.disconnect();
    }, 1500);
  }

  private osc(type: OscillatorType, freq: number, at: number): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    return o;
  }

  /** A burst of filtered noise that decays over `dur`. */
  private noise(out: AudioNode, at: number, dur: number, gain: number, type: BiquadFilterType, freq: number, q: number): void {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, at);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    src.connect(filter).connect(g).connect(out);
    src.start(at, Math.random() * Math.max(0, this.noiseBuffer.duration - dur - 0.05));
    src.stop(at + dur + 0.02);
  }

  private voice(p: Playing, e: MusicEvent, at: number): void {
    const ctx = this.ctx;
    const s = p.song.sound;
    const dur = e.steps * stepSeconds(p.song);
    const v = e.velocity;
    const f = 440 * Math.pow(2, (e.midi - 69) / 12);
    const out = p.bus;
    switch (e.instrument) {
      case 'pad': {
        // Two detuned oscillators per chord tone, through a low-pass.
        const pad = s.pad;
        const g = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = pad.cutoff;
        const end = at + Math.max(dur, pad.attack);
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(pad.gain * v, at + pad.attack);
        g.gain.setTargetAtTime(pad.gain * v * pad.sustain, at + pad.attack, pad.decay / 3);
        g.gain.setTargetAtTime(0, end, pad.release / 3);
        for (const detune of [-6, 6]) {
          const o = this.osc(pad.wave, f, at);
          o.detune.value = detune;
          o.connect(filter);
          o.start(at);
          o.stop(end + pad.release * 2);
        }
        filter.connect(g).connect(out);
        return;
      }
      case 'bass': {
        const bass = s.bass;
        const peak = bass.gain * v;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(peak, at + 0.006);
        g.gain.setTargetAtTime(peak * 0.55, at + 0.006, dur * 0.5);
        g.gain.setTargetAtTime(0, at + dur * 0.92, 0.03);
        const o = this.osc(bass.wave, f * bass.blip, at);
        if (bass.blip !== 1) o.frequency.exponentialRampToValueAtTime(f, at + 0.05);
        // The octave above: phone speakers cannot play the low root.
        const upper = this.osc('sine', f * 2, at);
        const ug = ctx.createGain();
        ug.gain.value = bass.octave;
        o.connect(g);
        upper.connect(ug).connect(g);
        g.connect(out);
        for (const n of [o, upper]) {
          n.start(at);
          n.stop(at + dur + 0.25);
        }
        return;
      }
      case 'bell': {
        const bell = s.bell;
        if (!bell) return;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(bell.gain * v, at + 0.004);
        g.gain.setTargetAtTime(0, at + 0.004, bell.decay / 3);
        const o = this.osc(bell.wave, f, at);
        const upper = this.osc('sine', f * 2, at);
        const ug = ctx.createGain();
        ug.gain.value = 0.25;
        o.connect(g);
        upper.connect(ug).connect(g);
        g.connect(out);
        g.connect(p.send);
        for (const n of [o, upper]) {
          n.start(at);
          n.stop(at + bell.decay * 2 + 0.1);
        }
        return;
      }
      case 'lead': {
        const lead = s.lead;
        const peak = lead.gain * v;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(peak, at + lead.attack);
        g.gain.setTargetAtTime(peak * 0.75, at + lead.attack, 0.15);
        g.gain.setTargetAtTime(0, at + dur * 0.95, 0.04);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = lead.cutoff;
        const o = this.osc(lead.wave, f, at);
        // Vibrato that grows in over the first 0.3 s of the note.
        const lfo = this.osc('sine', 5.5, at);
        const depth = ctx.createGain();
        depth.gain.setValueAtTime(0, at);
        depth.gain.linearRampToValueAtTime(lead.vibrato, at + Math.min(0.3, dur));
        lfo.connect(depth).connect(o.detune);
        o.connect(filter).connect(g);
        g.connect(out);
        g.connect(p.send);
        for (const n of [o, lfo]) {
          n.start(at);
          n.stop(at + dur + 0.3);
        }
        return;
      }
      case 'kick': {
        const g = ctx.createGain();
        const o = this.osc('sine', 150, at);
        o.frequency.exponentialRampToValueAtTime(45, at + 0.12);
        g.gain.setValueAtTime(s.kick * v, at);
        g.gain.exponentialRampToValueAtTime(0.001, at + 0.2);
        o.connect(g).connect(out);
        o.start(at);
        o.stop(at + 0.22);
        // A click on top, so that phone speakers play the kick too.
        this.noise(out, at, 0.012, s.kick * 0.15 * v, 'highpass', 2500, 0.7);
        return;
      }
      case 'clap': {
        if (s.clap <= 0) return;
        this.noise(out, at, 0.13, s.clap * v, 'bandpass', s.snare ?? 1600, 0.8);
        if (s.snare) {
          const g = ctx.createGain();
          const o = this.osc('triangle', 190, at);
          o.frequency.exponentialRampToValueAtTime(140, at + 0.08);
          g.gain.setValueAtTime(s.clap * 0.9 * v, at);
          g.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
          o.connect(g).connect(out);
          o.start(at);
          o.stop(at + 0.12);
        }
        return;
      }
      case 'hat':
        this.noise(out, at, 0.035, s.hat * v, 'highpass', 7500, 0.7);
        return;
    }
  }
}
