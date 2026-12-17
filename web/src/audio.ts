/**
 * Tiny synthesized sounds, no audio files. The context starts on the first
 * user gesture, as browsers require.
 */
import type { TierId } from '../../src/engine/tiers';

const TIER_NOTES: Record<TierId, number[]> = {
  prospie: [392],
  tour_guide: [392, 330],
  trippee: [440, 587],
  uga: [523, 659, 784],
  croo: [587, 740, 880, 1175],
  lone_pine: [784, 988, 1175, 1568],
};

export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;

  constructor(private enabled: () => boolean) {
    const unlock = () => {
      this.ensure();
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  private ensure(): AudioContext | null {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return this.ctx;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.32;
      this.master.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
    return this.ctx;
  }

  private tone(freq: number, start: number, dur: number, type: OscillatorType, vol: number, slideTo?: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, start + dur);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(vol, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    osc.connect(gain).connect(this.master!);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  private play(fn: (t: number) => void): void {
    if (!this.enabled()) return;
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    fn(ctx.currentTime + 0.01);
  }

  tap(): void {
    this.play((t) => this.tone(1400, t, 0.03, 'square', 0.08));
  }

  accepted(tier: TierId): void {
    const bell = tier === 'lone_pine';
    this.play((t) =>
      TIER_NOTES[tier].forEach((f, i) => {
        this.tone(f, t + i * (bell ? 0.11 : 0.07), bell ? 0.9 : 0.16, bell ? 'sine' : 'triangle', bell ? 0.5 : 0.4);
        if (bell) this.tone(f * 2, t + i * 0.11, 0.5, 'sine', 0.12);
      }),
    );
  }

  miss(): void {
    this.play((t) => {
      const ctx = this.ctx!;
      const len = Math.floor(ctx.sampleRate * 0.14);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 500;
      const gain = ctx.createGain();
      gain.gain.value = 0.55;
      src.connect(filter).connect(gain).connect(this.master!);
      src.start(t);
    });
  }

  /** A short filtered noise burst: wood knocks, footsteps, stamps. */
  private knock(t: number, dur: number, freq: number, vol: number, type: BiquadFilterType = 'bandpass'): void {
    const ctx = this.ctx!;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = freq;
    filter.Q.value = 1.2;
    const gain = ctx.createGain();
    gain.gain.value = vol;
    src.connect(filter).connect(gain).connect(this.master!);
    src.start(t);
  }

  /** Typing into the sign: a soft wood tap. */
  key(): void {
    this.play((t) => this.knock(t, 0.035, 1800 + Math.random() * 600, 0.3));
  }

  /** The prompt sign landing on its ropes. */
  thud(): void {
    this.play((t) => {
      this.knock(t, 0.08, 220, 0.7, 'lowpass');
      this.tone(80, t, 0.1, 'sine', 0.35, 50);
    });
  }

  /** Crossing into a new zone of the mountain. */
  zone(): void {
    this.play((t) => {
      this.tone(660, t, 0.25, 'triangle', 0.25);
      this.tone(990, t + 0.09, 0.35, 'triangle', 0.2);
    });
  }

  /** Passing a tier threshold on the way up; higher tiers ring higher. */
  guide(index: number): void {
    this.play((t) => this.tone(300 + index * 90, t, 0.05, 'triangle', 0.07));
  }

  /** The ink stamp landing on the register tag. */
  stamp(): void {
    this.play((t) => {
      this.knock(t, 0.09, 260, 0.8, 'lowpass');
      this.tone(90, t, 0.12, 'sine', 0.4, 50);
    });
  }

  tick(secondsLeft: number): void {
    this.play((t) => this.tone(secondsLeft <= 2 ? 1320 : 990, t, 0.04, 'square', 0.06));
  }

  timeout(): void {
    this.play((t) => this.tone(330, t, 0.45, 'square', 0.12, 140));
  }

  fanfare(big: boolean): void {
    const notes = big ? [523, 659, 784, 1047, 1319] : [523, 659, 784];
    this.play((t) => notes.forEach((f, i) => this.tone(f, t + i * 0.1, 0.3, 'triangle', 0.35)));
  }
}
