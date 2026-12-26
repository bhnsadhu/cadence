import type { SoundId } from "../engine/beat";
import { fft } from "../engine/dsp";
import type { Heard } from "../engine/types";
import { hz, LowPass, noise, RATE, sine } from "./synth";
import type { Singer } from "./voice";

/**
 * Sounds as sketches of a few dozen bytes, so a whole beat can travel inside a link. A tap becomes
 * a handful of ringing tones and some hiss, a voice becomes its overtones. Everything in a sketch
 * is a small whole number, and the same sketch always sounds the same.
 */

/** A tone that starts with the tap and dies away. */
export interface Tone {
  /** In 36ths of an octave above 70 Hz, 0 to 255. */
  pitch: number;
  /** How long it rings, 0 to 15. */
  ring: number;
  /** In steps of 3 dB under the loudest a tone can be, 0 to 15. */
  soft: number;
  /** Where in its turn it starts, in eighths. */
  phase: number;
}

export interface TapSketch {
  /** In hundredths of a second. */
  length: number;
  tones: Tone[];
  /** Hiss: for each band its loudness at each moment, in steps of 4 dB down to 15 for silence. */
  hiss: number[][];
}

export interface VoiceSketch {
  /** How strong each overtone is, in steps of 3 dB under the strongest, 0 to 15. */
  overtones: number[];
  /** The air in the voice, in steps of 6 dB under it, 0 to 7. */
  air: number;
}

/** One hummed note, in hundredths of a second and quarters of a semitone. */
export interface NoteSketch {
  start: number;
  length: number;
  pitch: number;
  /** 0 to 7 */
  loud: number;
  /** How far the voice strays from the pitch at the start, on the way and at the end, -7 to 7. */
  bend: number[];
}

/** What stands in for a recording when a beat travels. */
export interface Sketches {
  taps: Partial<Record<SoundId, TapSketch>>;
  /** Null when nobody hummed, or not clearly enough to sing with. */
  voice: VoiceSketch | null;
  notes: NoteSketch[];
  /** Which sound each hit is. */
  sounds: SoundId[];
}

const TONES = 6;
const OVERTONES = 14;
export const BANDS = 13;
/** When the loudness of the hiss is written down, in seconds. Close together at first, where taps are busy. */
const MOMENTS = [0, 0.003, 0.008, 0.018, 0.035, 0.06, 0.1, 0.16];
export const MOMENTS_COUNT = MOMENTS.length;
const middleOf = (m: number) => (m === 0 ? 0 : (MOMENTS[m] + (MOMENTS[m + 1] ?? 0.33)) / 2);
const CENTRES = Array.from({ length: BANDS }, (_, b) => 120 * (11000 / 120) ** (b / (BANDS - 1)));

const pitchOf = (t: Pick<Tone, "pitch">) => 70 * 2 ** (t.pitch / 36);
const ringOf = (t: Pick<Tone, "ring">) => 0.0015 * 1.37 ** t.ring;
const db = (v: number) => 10 ** (v / 20);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** The loudest a tone and a band of hiss can be. */
const TONE_TOP = 2;
const HISS_TOP = 0.3;
const HISS_STEP = 4;
const hissOf = (v: number) => (v >= 15 ? 0 : HISS_TOP * db(-HISS_STEP * v));

// ---- taps ----

export function sketchTap(x: Float32Array): TapSketch {
  const length = clamp(Math.round((x.length / RATE) * 100), 1, 33);
  const at = startOf(x);
  const tones = findTones(x, at);
  const rest = Float64Array.from(x);
  settle(ring(tones, x.length, at), at).forEach((v, i) => (rest[i] -= v));
  return { length, tones, hiss: findHiss(rest, at) };
}

/** Plays a tap from its sketch, at the same level as one that was cut from a recording. */
export function playTap(s: TapSketch): Float32Array {
  const n = Math.round((s.length / 100) * RATE);
  const y = ring(s.tones, n, 0);
  blow(s.hiss.map((row) => row.map(hissOf)), n, 0).forEach((v, i) => (y[i] += v));
  settle(y, 0);
  let top = 1e-9;
  for (const v of y) top = Math.max(top, Math.abs(v));
  return Float32Array.from(y, (v) => (v * 0.9) / top);
}

function startOf(x: Float32Array): number {
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  let i = 0;
  while (i < x.length - 1 && Math.abs(x[i]) < top * 0.1) i++;
  return Math.max(0, i - 8);
}

/** No click at the start and nothing left at the end, like every tap that is cut from a recording. */
function settle(y: Float64Array, at: number): Float64Array {
  const fade = Math.min(y.length * 0.5, 0.05 * RATE);
  for (let i = 0; i < y.length; i++) {
    const open = i < at ? 0 : Math.min(1, (i - at) / 13);
    const close = Math.min(1, (y.length - i) / fade);
    y[i] *= open * close * close;
  }
  return y;
}

function ring(tones: Tone[], n: number, at: number): Float64Array {
  const y = new Float64Array(n);
  for (const t of tones) {
    const a = TONE_TOP * db(-3 * t.soft);
    walk(t, Math.min(n - at, Math.ceil(ringOf(t) * RATE * 8)), (i, c, s) => {
      y[at + i] += a * (c * Math.cos((t.phase * Math.PI) / 4) + s * Math.sin((t.phase * Math.PI) / 4));
    });
  }
  return y;
}

/** Steps through a dying cosine and sine without working either of them out more than once. */
function walk(t: Pick<Tone, "pitch" | "ring">, n: number, step: (i: number, c: number, s: number) => void) {
  const w = (2 * Math.PI * pitchOf(t)) / RATE;
  const keep = Math.exp(-1 / (ringOf(t) * RATE));
  const cr = Math.cos(w) * keep;
  const ci = Math.sin(w) * keep;
  let c = 1;
  let s = 0;
  for (let i = 0; i < n; i++) {
    step(i, c, s);
    const next = c * cr - s * ci;
    s = c * ci + s * cr;
    c = next;
  }
}

/** Finds the tone that explains most of the sound, takes it out, and looks again. */
function findTones(x: Float32Array, at: number): Tone[] {
  const found: Pick<Tone, "pitch" | "ring">[] = [];
  let rest = Float64Array.from(x.subarray(at));
  let parts: number[] = [];
  while (found.length < TONES) {
    let best = { pitch: 0, ring: 0, worth: 0 };
    const look = (pitch: number, long: number) => {
      const worth = worthOf(rest, { pitch, ring: long });
      if (worth > best.worth) best = { pitch, ring: long, worth };
    };
    for (let p = 0; p < 252; p += 3) for (let r = 0; r < 16; r += 2) look(p, r);
    const near = { ...best };
    for (let p = Math.max(0, near.pitch - 2); p <= Math.min(255, near.pitch + 2); p++) {
      for (let r = Math.max(0, near.ring - 1); r <= Math.min(15, near.ring + 1); r++) look(p, r);
    }
    if (best.worth < 1e-6 || found.some((t) => t.pitch === best.pitch && t.ring === best.ring)) break;
    found.push({ pitch: best.pitch, ring: best.ring });
    ({ rest, parts } = without(x.subarray(at), found));
  }
  return found.flatMap((t, i) => {
    const c = parts[2 * i];
    const s = parts[2 * i + 1];
    const soft = Math.max(0, Math.round((-20 * Math.log10(Math.hypot(c, s) / TONE_TOP + 1e-9)) / 3));
    if (soft > 15) return [];
    return [{ ...t, soft, phase: (Math.round((Math.atan2(s, c) * 4) / Math.PI) + 8) % 8 }];
  });
}

/** How much of a sound's energy one tone can take away. */
function worthOf(x: Float64Array, t: Pick<Tone, "pitch" | "ring">): number {
  let xc = 0;
  let xs = 0;
  let cc = 0;
  let ss = 0;
  let cs = 0;
  walk(t, Math.min(x.length, Math.ceil(ringOf(t) * RATE * 5)), (i, c, s) => {
    xc += x[i] * c;
    xs += x[i] * s;
    cc += c * c;
    ss += s * s;
    cs += c * s;
  });
  const det = cc * ss - cs * cs;
  return det < 1e-9 ? 0 : (xc * (xc * ss - xs * cs) + xs * (xs * cc - xc * cs)) / det;
}

/** Fits all tones together (least squares) and returns how much of each there is, and what is left. */
function without(x: Float32Array, tones: Pick<Tone, "pitch" | "ring">[]): { rest: Float64Array<ArrayBuffer>; parts: number[] } {
  const waves = tones.flatMap((t) => {
    const n = Math.min(x.length, Math.ceil(ringOf(t) * RATE * 6));
    const c = new Float64Array(n);
    const s = new Float64Array(n);
    walk(t, n, (i, a, b) => {
      c[i] = a;
      s[i] = b;
    });
    return [c, s];
  });
  const size = waves.length;
  const dot = (a: Float64Array | Float32Array, b: Float64Array) => {
    let sum = 0;
    for (let i = 0; i < Math.min(a.length, b.length); i++) sum += a[i] * b[i];
    return sum;
  };
  const rows = waves.map((a, i) => [...waves.map((b, j) => dot(a, b) * (i === j ? 1.0005 : 1)), dot(x, a)]);
  for (let k = 0; k < size; k++) {
    let top = k;
    for (let r = k + 1; r < size; r++) if (Math.abs(rows[r][k]) > Math.abs(rows[top][k])) top = r;
    [rows[k], rows[top]] = [rows[top], rows[k]];
    for (let r = 0; r < size; r++) {
      if (r === k) continue;
      const f = rows[r][k] / rows[k][k];
      for (let c = k; c <= size; c++) rows[r][c] -= f * rows[k][c];
    }
  }
  const parts = rows.map((r, k) => r[size] / r[k]);
  const rest = Float64Array.from(x);
  waves.forEach((w, k) => {
    for (let i = 0; i < w.length; i++) rest[i] -= parts[k] * w[i];
  });
  return { rest, parts };
}

// ---- hiss ----

const SIZE = 32768;

/** Splits a sound into bands that add up to all of it. */
function split(x: ArrayLike<number>): Float64Array[] {
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let i = 0; i < Math.min(SIZE, x.length); i++) re[i] = x[i];
  fft(re, im);
  return CENTRES.map((centre, b) => {
    const r = new Float64Array(SIZE);
    const m = new Float64Array(SIZE);
    for (let k = 1; k < SIZE / 2; k++) {
      const f = (k * RATE) / SIZE;
      if (f < 45 || f > 15500) continue;
      const beside = f <= centre ? CENTRES[b - 1] : CENTRES[b + 1];
      const away = beside === undefined ? 0 : Math.log(f / centre) / Math.log(beside / centre);
      if (away >= 1) continue;
      const g = Math.cos((Math.PI / 2) * away) / SIZE;
      r[k] = re[k] * g;
      m[k] = im[k] * g;
      r[SIZE - k] = r[k];
      m[SIZE - k] = -m[k];
    }
    fft(m, r); // with its parts swapped, the transform runs backwards
    return r.slice(0, x.length);
  });
}

/** One second of the same noise in every band, equally strong. */
let still: { n: number; bands: Float64Array[] } | null = null;
function noiseBands(n: number): Float64Array[] {
  if (still?.n !== n) {
    const next = noise(5);
    const bands = split(Float64Array.from({ length: n }, next));
    for (const b of bands) {
      const g = 1 / Math.sqrt(b.reduce((s, v) => s + v * v, 0) / n);
      for (let i = 0; i < n; i++) b[i] *= g;
    }
    still = { n, bands };
  }
  return still.bands;
}

/** Noise with the given loudness in each band and moment. In between it changes evenly, in decibels. */
function blow(loud: number[][], n: number, at: number): Float64Array {
  const out = new Float64Array(n);
  const bands = noiseBands(n);
  loud.forEach((row, b) => {
    if (row.every((v) => v === 0)) return;
    const level = row.map((v) => Math.log(Math.max(1e-5, v)));
    let m = 0;
    for (let i = at; i < n; i++) {
      const t = (i - at) / RATE;
      while (m < MOMENTS_COUNT - 2 && t > middleOf(m + 1)) m++;
      const k = Math.min(1.5, (t - middleOf(m)) / (middleOf(m + 1) - middleOf(m)));
      out[i] += bands[b][i] * Math.exp(level[m] + (level[m + 1] - level[m]) * k);
    }
  });
  return out;
}

/** Finds the loudness that makes the hiss come out like the real thing, by trying and correcting. */
function findHiss(rest: Float64Array, at: number): number[][] {
  const cuts = [...MOMENTS, 1].map((t) => Math.min(rest.length, Math.round(at + t * RATE)));
  const measure = (x: Float64Array) =>
    split(x).map((band) =>
      MOMENTS.map((_, m) => {
        let sum = 0;
        for (let i = cuts[m]; i < cuts[m + 1]; i++) sum += band[i] ** 2;
        return Math.sqrt(sum / Math.max(1, cuts[m + 1] - cuts[m]));
      }),
    );
  const want = measure(rest);
  let loud = want;
  for (let round = 0; round < 3; round++) {
    const got = measure(blow(loud, rest.length, at));
    loud = loud.map((row, b) => row.map((v, m) => (cuts[m + 1] > cuts[m] ? v * clamp(want[b][m] / (got[b][m] + 1e-9), 0.5, 2) : 0)));
  }
  return loud.map((row) => row.map((v) => clamp(Math.round((-20 * Math.log10(v / HISS_TOP + 1e-9)) / HISS_STEP), 0, 15)));
}

// ---- voices ----

/** Averages the overtones over everything that was hummed. Loud moments count for more. */
export function sketchVoice(s: Singer): VoiceSketch {
  const power = new Float64Array(OVERTONES);
  let air = 0;
  let all = 1e-12;
  const steady = s.marks.filter((m) => m.clean && s.notes.some((n) => m.at / RATE > n.start + 0.02 && m.at / RATE < n.end - 0.02));
  for (let q = 0; q < steady.length; q += 3) {
    const { at, period } = steady[q];
    const span = Math.round(period * 4);
    const from = Math.round(at - span / 2);
    if (from < 0 || from + span > s.take.length) continue;
    const x = Float64Array.from({ length: span }, (_, i) => s.take[from + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / span)));
    const total = x.reduce((sum, v) => sum + v * v, 0) / (span * 0.375);
    let sung = 0;
    for (let k = 0; k < OVERTONES && (k + 1) / period < 0.45; k++) {
      let c = 0;
      let d = 0;
      for (let i = 0; i < span; i++) {
        c += x[i] * Math.cos((2 * Math.PI * (k + 1) * i) / period);
        d += x[i] * Math.sin((2 * Math.PI * (k + 1) * i) / period);
      }
      const p = (8 * (c * c + d * d)) / (span * span);
      power[k] += p;
      sung += p;
    }
    air += Math.max(0, total - sung);
    all += total;
  }
  const top = Math.max(1e-12, ...power);
  return {
    overtones: Array.from(power, (p) => clamp(Math.round((-10 * Math.log10(p / top + 1e-12)) / 3), 0, 15)),
    air: clamp(Math.round((-10 * Math.log10(air / all + 1e-12)) / 6), 0, 7),
  };
}

const smooth = (t: number) => t * t * (3 - 2 * t);
/** Voices closer together than this belong to one breath. */
const BREATH = 9;

export function sketchNotes(heard: Pick<Heard, "notes" | "line">): NoteSketch[] {
  const levels = heard.notes.map((n) => {
    const part = heard.line.slice(Math.round(n.start * 100), Math.round(n.end * 100) + 1);
    return part.reduce((s, f) => s + f.level, 0) / Math.max(1, part.length);
  });
  const loudest = Math.max(1e-9, ...levels);
  return heard.notes.map((n, i) => {
    const start = Math.round(n.start * 100);
    const length = Math.max(3, Math.round(n.end * 100) - start);
    const pitch = Math.round(n.midi * 4);
    const near = (at: number) => {
      const some = heard.line.slice(Math.max(start, at - 2), Math.min(start + length, at + 2) + 1).flatMap((f) => (f.midi === null ? [] : [f.midi]));
      some.sort((a, b) => a - b);
      return some.length ? clamp(Math.round(some[some.length >> 1] * 4 - pitch), -7, 7) : 0;
    };
    return { start, length, pitch, loud: clamp(Math.round((levels[i] / loudest) * 7), 1, 7), bend: [0, 1, 2, 3].map((k) => near(Math.round(start + (length * k) / 3))) };
  });
}

/** The line of a voice, 100 times a second, as it was before it was sketched. */
export function lineOf(notes: NoteSketch[], seconds: number): Heard["line"] {
  const line: Heard["line"] = Array.from({ length: Math.ceil(seconds * 100) + 1 }, () => ({ midi: null, level: 0 }));
  const put = (i: number, midi: number, level: number) => {
    if (i >= 0 && i < line.length) line[i] = { midi, level };
  };
  notes.forEach((n, k) => {
    for (let i = 0; i <= n.length; i++) {
      const at = (i / n.length) * (n.bend.length - 1);
      const j = Math.min(n.bend.length - 2, Math.floor(at));
      const bend = n.bend[j] + (n.bend[j + 1] - n.bend[j]) * smooth(at - j);
      put(n.start + i, (n.pitch + bend) / 4, 0.04 * n.loud * Math.min(1, (i + 1.5) / 5, (n.length - i + 1.5) / 6));
    }
    const next = notes[k + 1];
    const end = n.start + n.length;
    if (!next || next.start <= end || next.start - end > BREATH) return;
    const from = n.pitch + n.bend.at(-1)!;
    const to = next.pitch + next.bend[0];
    for (let i = end + 1; i < next.start; i++) put(i, (from + (to - from) * smooth((i - end) / (next.start - end))) / 4, 0.02 * Math.min(n.loud, next.loud));
  });
  return line;
}

/** Hums a line. A little unsteady in pitch and strength, because nobody is a machine. */
export function hum(v: VoiceSketch, line: Heard["line"]): Float32Array {
  const out = new Float32Array(Math.max(0, Math.round((line.length - 1) * (RATE / 100))));
  const strength = v.overtones.map((o) => (o >= 15 ? 0 : db(-3 * o)));
  const next = noise(3);
  const dull = [new LowPass(1800, 0.6), new LowPass(1800, 0.6)];
  const air = 3.6 * db(-6 * v.air);
  let turns = 0;
  let sharp = 0;
  let strong = 0;
  let last = 60;
  for (let i = 0; i < out.length; i++) {
    const at = (i / RATE) * 100;
    const k = Math.floor(at);
    const [a, b] = [line[k], line[k + 1]];
    const level = a.level + (b.level - a.level) * (at - k);
    if (level <= 0) continue;
    if (a.midi !== null) last = b.midi === null ? a.midi : a.midi + (b.midi - a.midi) * (at - k);
    if (turns >= 1) {
      turns -= 1;
      sharp = sharp * 0.6 + next() * 0.06;
      strong = strong * 0.6 + next() * 0.05;
    }
    const f = hz(last + sharp);
    turns += f / RATE;
    let tone = 0;
    for (let n = 0; n < strength.length && f * (n + 1) < 12000; n++) if (strength[n]) tone += strength[n] * sine(turns * (n + 1) + 0.13 * n * n);
    out[i] = level * (tone * (1 + strong) + dull[1].next(dull[0].next(next())) * air);
  }
  return out;
}

/** For a hum that was heard but can't be sung with. */
const PLAIN: VoiceSketch = { overtones: [0, 8, 9, 12, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15], air: 6 };

/** The whole recording again, from its sketches: the hum, and every tap at its time. */
export function perform(heard: Pick<Heard, "seconds" | "hits" | "line">, from: Sketches, taps: ReadonlyMap<SoundId, Float32Array>): Float32Array {
  const out = new Float32Array(Math.round(heard.seconds * RATE));
  out.set(hum(from.voice ?? PLAIN, heard.line).subarray(0, out.length));
  heard.hits.forEach((h, k) => {
    const tap = taps.get(from.sounds[k]);
    const at = Math.round(h.time * RATE);
    if (tap) for (let i = 0; i < tap.length && at + i < out.length; i++) out[at + i] += tap[i] * h.velocity * 0.75;
  });
  return out;
}
