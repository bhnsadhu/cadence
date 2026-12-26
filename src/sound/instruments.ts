import type { StyleId } from "../engine/types";
import { gated, hz, LowPass, noise, RATE, saw, silence, sine, type Sound } from "./synth";

/** Each style has its own keys, bass and lead. */
export type Part = "keys" | "bass" | "lead";

/** Plays one or more notes together for `seconds`, with whatever ring they leave behind. */
export function playNotes(style: StyleId, part: Part, midis: number[], seconds: number): Sound {
  const [voice, tail, level] = BOOK[style][part];
  const out = silence(seconds + tail);
  const each = level / Math.sqrt(midis.length);
  midis.forEach((midi, i) => voice(out, hz(midi), seconds, each, i));
  return fadeEnd(out);
}

/** Adds one note to `out`. `index` tells the notes of a chord apart. */
type Voice = (out: Sound, freq: number, gate: number, level: number, index: number) => void;

/** Struck metal bar and a bell-like tine: the electric piano under half of all lofi. */
const electricPiano =
  (bark: number, ring: number, cutoff: number): Voice =>
  (out, freq, gate, level, index) => {
    const start = Math.round(index * 0.006 * RATE); // fingers don't land together
    const life = ring * (220 / freq) ** 0.45;
    const tine = Math.min(14, 9000 / freq);
    const tone = new LowPass(cutoff);
    const step = freq / RATE;
    const hush = noise(index + 1);
    const thump = new LowPass(260);
    const centre = new LowPass(24); // the bent wave is off centre; this follows it
    for (let i = start; i < out.left.length; i++) {
      const t = (i - start) / RATE;
      const p = (i - start) * step;
      const body = sine(p + ((bark * Math.exp(-t / (life * 0.4)) + 0.22) * sine(p)) / 6.283);
      const bell = sine(p + ((0.55 * Math.exp(-t / 0.13)) * sine(p * tine)) / 6.283) * Math.exp(-t / 0.55);
      const raw = (0.8 * body + 0.2 * bell) * Math.exp(-t / life) + thump.next(hush()) * 0.5 * Math.exp(-t / 0.008);
      const warm = Math.tanh(1.15 * (raw + 0.14 * raw * raw));
      const y = tone.next(warm - centre.next(warm)) * gated(t, gate, 0.0025, 0.22) * level;
      const sway = 0.16 * sine(t * 4.7 + 0.25);
      out.left[i] += y * (1 - sway);
      out.right[i] += y * (1 + sway);
    }
  };

/** Detuned saws behind a slowly opening filter. */
const pad: Voice = (out, freq, gate, level, index) => {
  const voices = [-9, 5, 8, -4].map((cents, i) => ({ dt: (freq * 2 ** (cents / 1200)) / RATE, t: (0.13 + 0.37 * i + 0.21 * index) % 1 }));
  const filters = [new LowPass(700), new LowPass(700)];
  const second = [new LowPass(1800), new LowPass(1800)];
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    if (i % 64 === 0) {
      const cutoff = 520 + 900 * (1 - Math.exp(-t / 0.7)) + 120 * sine(t * 0.35);
      filters.forEach((f) => f.tune(cutoff, 0.9));
    }
    const y = voices.map((v) => {
      const s = saw(v.t, v.dt);
      v.t += v.dt;
      if (v.t >= 1) v.t -= 1;
      return s;
    });
    const env = gated(t, gate, 0.16, 0.7) * level * 0.7;
    out.left[i] += second[0].next(filters[0].next(y[0] + 0.7 * y[1] + 0.25 * y[2])) * env;
    out.right[i] += second[1].next(filters[1].next(y[2] + 0.7 * y[3] + 0.25 * y[0])) * env;
  }
};

/** The short, bright chord that answers the kick in house. */
const stab: Voice = (out, freq, gate, level, index) => {
  const voices = [-11, 7, 11, -6].map((cents, i) => ({ dt: (freq * 2 ** (cents / 1200)) / RATE, t: (0.29 * i + 0.17 * index) % 1 }));
  const filters = [new LowPass(3000), new LowPass(3000)];
  const second = [new LowPass(5000), new LowPass(5000)];
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    if (i % 32 === 0) filters.forEach((f) => f.tune(420 + 3400 * Math.exp(-t / 0.085), 1.3));
    const y = voices.map((v) => {
      const s = saw(v.t, v.dt);
      v.t += v.dt;
      if (v.t >= 1) v.t -= 1;
      return s;
    });
    const organ = 0.5 * sine((i * freq) / RATE) + 0.25 * sine((2 * i * freq) / RATE);
    const env = gated(t, gate, 0.003, 0.14) * Math.exp(-t / 0.28) * level;
    out.left[i] += second[0].next(filters[0].next(0.6 * (y[0] + y[1]) + organ)) * env;
    out.right[i] += second[1].next(filters[1].next(0.6 * (y[2] + y[3]) + organ)) * env;
  }
};

/** A finger on a thick string. The overtones die first, so it starts bright and ends round. */
const upright =
  (life: number, bright: number): Voice =>
  (out, freq, gate, level) => {
    const partials = [1, 2, 3, 4, 5, 6].map((k) => ({ k, a: k ** -bright * (k === 2 ? 1.3 : 1), life: life / k ** 0.85 }));
    const tone = new LowPass(1500);
    const finger = noise(3);
    const pluck = new LowPass(700);
    for (let i = 0; i < out.left.length; i++) {
      const t = i / RATE;
      // The string starts a touch sharp, as a plucked one does.
      const p = (freq / RATE) * i + freq * 0.012 * 0.03 * (1 - Math.exp(-t / 0.03));
      let y = pluck.next(finger()) * 0.9 * Math.exp(-t / 0.006);
      for (const h of partials) y += h.a * sine(p * h.k) * Math.exp(-t / h.life);
      const s = tone.next(Math.tanh(1.1 * y)) * gated(t, gate, 0.004, 0.09) * level;
      out.left[i] += s;
      out.right[i] += s;
    }
  };

/** A long, falling sine pushed into distortion, which is what lets small speakers play it. */
const sub808: Voice = (out, freq, gate, level) => {
  const tone = new LowPass(2400);
  let phase = 0;
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    phase += (freq * (1 + 1.7 * Math.exp(-t / 0.016))) / RATE;
    const y = Math.exp(-t / 1.05) * sine(phase);
    const s = tone.next(Math.tanh(2.9 * (y + 0.06)) - Math.tanh(0.17)) * gated(t, gate, 0.0015, 0.07) * level;
    out.left[i] += s;
    out.right[i] += s;
  }
};

/** Organ pipes with the lid snapped shut: the bass of a hundred house records. */
const organBass: Voice = (out, freq, gate, level) => {
  const pipes = [
    [1, 1, 0.3],
    [2, 0.7, 0.2],
    [3, 0.34, 0.12],
    [4, 0.4, 0.08],
    [6, 0.2, 0.05],
    [8, 0.12, 0.03],
  ];
  const tone = new LowPass(2600);
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    const p = (freq / RATE) * i;
    let y = 0;
    for (const [k, a, life] of pipes) y += a * sine(p * k) * Math.exp(-t / life);
    const s = tone.next(Math.tanh(0.95 * y)) * gated(t, gate, 0.002, 0.06) * level;
    out.left[i] += s;
    out.right[i] += s;
  }
};

/** Struck bars, each partial ringing for its own time. */
const bars =
  (partials: [ratio: number, amount: number, life: number][], strike: number, wobble = 0): Voice =>
  (out, freq, gate, level) => {
    const hit = noise(5);
    const soft = new LowPass(2400);
    const parts = partials.filter(([r]) => r * freq < 14000);
    for (let i = 0; i < out.left.length; i++) {
      const t = i / RATE;
      const p = (freq / RATE) * i;
      let y = soft.next(hit()) * strike * Math.exp(-t / 0.005);
      for (const [ratio, amount, life] of parts) y += amount * sine(p * ratio) * Math.exp(-t / life);
      const s = y * gated(t, gate + 0.12, 0.0015, 0.35) * level * (1 + wobble * sine(t * 5.4));
      out.left[i] += s;
      out.right[i] += s;
    }
  };

/** Frequency modulation at a ratio that isn't whole, which is what makes it a bell. */
const bell: Voice = (out, freq, gate, level) => {
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    const p = (freq / RATE) * i;
    const y =
      0.75 * sine(p + (1.9 * Math.exp(-t / 0.22) * sine(p * 3.5)) / 6.283) * Math.exp(-t / 0.9) +
      0.25 * sine(p * 2.003 + (0.8 * Math.exp(-t / 0.1) * sine(p * 7.01)) / 6.283) * Math.exp(-t / 0.45);
    const s = y * gated(t, gate + 0.1, 0.0015, 0.5) * level;
    out.left[i] += s * (1 + 0.12 * sine(t * 0.8));
    out.right[i] += s * (1 - 0.12 * sine(t * 0.8));
  }
};

const pluck: Voice = (out, freq, gate, level) => {
  const tone = [new LowPass(2000), new LowPass(2000)];
  const dt = [freq * 1.003, freq * 0.997].map((f) => f / RATE);
  const at = [0, 0.4];
  for (let i = 0; i < out.left.length; i++) {
    const t = i / RATE;
    if (i % 32 === 0) tone.forEach((f) => f.tune(700 + 5200 * Math.exp(-t / 0.07), 1.1));
    const env = gated(t, gate, 0.002, 0.18) * (0.25 + 0.75 * Math.exp(-t / 0.2)) * level * 0.8;
    const y = at.map((p, k) => {
      const s = saw(p, dt[k]);
      at[k] = (p + dt[k]) % 1;
      return tone[k].next(s) * env;
    });
    out.left[i] += y[0] + 0.3 * y[1];
    out.right[i] += y[1] + 0.3 * y[0];
  }
};

const KALIMBA: [number, number, number][] = [
  [1, 0.8, 0.7],
  [2.0, 0.1, 0.3],
  [5.4, 0.16, 0.09],
  [9.1, 0.05, 0.04],
];
const VIBES: [number, number, number][] = [
  [1, 0.8, 1.3],
  [3.93, 0.2, 0.4],
  [9.2, 0.05, 0.1],
];

/** Voice, how long it rings on after the note, and how loud it is. */
const BOOK: Record<StyleId, Record<Part, [Voice, number, number]>> = {
  lofi: { keys: [electricPiano(1.0, 2.4, 3200), 0.4, 0.42], bass: [upright(1.5, 1.35), 0.15, 0.42], lead: [bars(KALIMBA, 0.35), 0.6, 0.5] },
  trap: { keys: [pad, 1.1, 0.3], bass: [sub808, 0.12, 0.5], lead: [bell, 0.9, 0.42] },
  house: { keys: [stab, 0.25, 0.4], bass: [organBass, 0.1, 0.46], lead: [pluck, 0.3, 0.4] },
  boombap: { keys: [electricPiano(2.1, 1.3, 2600), 0.35, 0.42], bass: [upright(1.1, 1.15), 0.12, 0.44], lead: [bars(VIBES, 0.2, 0.14), 0.7, 0.5] },
};

/** The last few milliseconds go to zero, so a cut-off ring never clicks. */
function fadeEnd(s: Sound): Sound {
  const n = Math.min(s.left.length, Math.round(0.02 * RATE));
  for (let i = 0; i < n; i++) {
    const at = s.left.length - 1 - i;
    s.left[at] *= i / n;
    s.right[at] *= i / n;
  }
  return s;
}
