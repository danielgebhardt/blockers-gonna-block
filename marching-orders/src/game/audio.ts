/** Synthesised sound effects (WebAudio). No audio files. */

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let enabled = true;
let noiseBuf: AudioBuffer | null = null;

export function setSound(on: boolean) {
  enabled = on;
}

/** Must be called from a user gesture at least once (autoplay policies). */
export function unlockAudio() {
  try {
    if (!ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.5;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.ratio.value = 8;
      master.connect(comp).connect(ctx.destination);
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    // iOS also has a non-standard 'interrupted' state (calls, backgrounding)
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  } catch {
    /* no sound is fine */
  }
}

function ready(): AudioContext | null {
  if (!enabled || !ctx || !master || ctx.state !== 'running') return null;
  return ctx;
}

function tone(
  freq: number,
  dur: number,
  opts: { type?: OscillatorType; to?: number; vol?: number; delay?: number; attack?: number } = {},
) {
  const c = ready();
  if (!c) return;
  const t = c.currentTime + (opts.delay ?? 0);
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = opts.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opts.to) o.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
  const v = opts.vol ?? 0.3;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + (opts.attack ?? 0.005));
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(master!);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur: number, opts: { type?: BiquadFilterType; freq?: number; to?: number; q?: number; vol?: number; delay?: number } = {}) {
  const c = ready();
  if (!c || !noiseBuf) return;
  const t = c.currentTime + (opts.delay ?? 0);
  const src = c.createBufferSource();
  src.buffer = noiseBuf;
  const f = c.createBiquadFilter();
  f.type = opts.type ?? 'bandpass';
  f.frequency.setValueAtTime(opts.freq ?? 1000, t);
  if (opts.to) f.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
  f.Q.value = opts.q ?? 1;
  const g = c.createGain();
  const v = opts.vol ?? 0.3;
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(v, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f).connect(g).connect(master!);
  src.start(t, Math.random() * 0.5);
  src.stop(t + dur + 0.02);
}

const PENTA = [0, 2, 4, 7, 9];
const note = (step: number, base = 523.25) => base * Math.pow(2, (PENTA[step % 5] + 12 * Math.floor(step / 5)) / 12);

let lastPatter = 0;

export const sfx = {
  /** A squad is sent out. */
  send() {
    tone(440, 0.09, { to: 660, vol: 0.16, type: 'triangle' });
    noise(0.06, { type: 'highpass', freq: 3000, vol: 0.08 });
  },
  /** Tiny footsteps while ants are marching (rate-limited). */
  patter() {
    const c = ready();
    if (!c || c.currentTime - lastPatter < 0.11) return;
    lastPatter = c.currentTime;
    noise(0.025, { type: 'highpass', freq: 4200 + Math.random() * 1500, vol: 0.035 });
  },
  /** A crumb is picked up; k counts up within a squad's lap. */
  take(k: number) {
    tone(note(Math.min(k, 14), 392), 0.12, { vol: 0.13, type: 'triangle' });
    noise(0.04, { type: 'bandpass', freq: 2400, q: 2, vol: 0.1 });
  },
  /** A squad is full and heads home. */
  home() {
    tone(784, 0.12, { vol: 0.12, type: 'sine' });
    tone(1175, 0.22, { vol: 0.12, type: 'sine', delay: 0.07 });
    noise(0.15, { type: 'highpass', freq: 6000, vol: 0.05, delay: 0.05 });
  },
  /** A hungry squad settles into a chamber. */
  rest() {
    tone(260, 0.12, { to: 180, vol: 0.18, type: 'triangle' });
    noise(0.06, { type: 'lowpass', freq: 700, vol: 0.1 });
  },
  jam() {
    tone(196, 0.25, { vol: 0.22, type: 'square', attack: 0.01 });
    tone(185, 0.3, { vol: 0.22, type: 'square', delay: 0.2, attack: 0.01 });
    noise(0.3, { type: 'lowpass', freq: 900, vol: 0.15 });
  },
  stuck() {
    tone(392, 0.22, { vol: 0.16, type: 'triangle' });
    tone(311, 0.32, { vol: 0.16, type: 'triangle', delay: 0.18 });
  },
  nope() {
    tone(150, 0.1, { to: 110, vol: 0.18 });
  },
  button() {
    tone(660, 0.05, { vol: 0.12, type: 'triangle' });
  },
  dig() {
    noise(0.3, { type: 'lowpass', freq: 1200, to: 300, vol: 0.3 });
    tone(220, 0.15, { to: 330, vol: 0.12, type: 'triangle', delay: 0.2 });
  },
  hint() {
    tone(784, 0.14, { vol: 0.12, type: 'sine' });
    tone(1175, 0.2, { vol: 0.1, type: 'sine', delay: 0.08 });
  },
  win() {
    [0, 2, 4, 5, 7].forEach((s, i) => tone(note(s), 0.45, { vol: 0.15, type: 'triangle', delay: i * 0.09 }));
    noise(0.6, { type: 'highpass', freq: 6000, vol: 0.08, delay: 0.4 });
    tone(note(10), 0.8, { vol: 0.12, delay: 0.48 });
  },
  star(i: number) {
    tone(note(5 + i * 2), 0.25, { vol: 0.14, type: 'triangle' });
  },
};
