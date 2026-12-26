import type { Heard } from "../engine/types";
import { stretchTape } from "./resample";
import { hz, LowPass, noise, RATE } from "./synth";

/**
 * Sings with the user's own hum. The recording is cut into single vibrations, and those are laid
 * down again at the pitch and time of the notes in the beat. The colour of the voice stays.
 */
export interface Singer {
  /** The recording at RATE. */
  take: Float32Array;
  /** One point per vibration of the voice, in samples. */
  marks: Mark[];
  notes: (Heard["notes"][number] & { rms: number })[];
  line: Heard["line"];
  /** The steadiest long note, for notes that were never hummed. */
  best: number;
  /** How far the written melody sits above the voice, in semitones. */
  shift: number;
}

interface Mark {
  at: number;
  /** Length of the vibration, in samples. */
  period: number;
  /** False where a tap covers the voice. */
  clean: boolean;
}

export interface SungNote {
  /** Seconds into the loop. */
  start: number;
  seconds: number;
  midi: number;
  velocity: number;
  /** The heard note to sing it with. */
  from?: number;
}

const FRAMES = 100; // pitch readings per second

/** Finds every vibration of the voice. Null when there is no humming to work with. */
export function listen(take: Float32Array, heard: Pick<Heard, "line" | "notes" | "hits" | "shift">): Singer | null {
  if (heard.notes.length === 0) return null;
  const pitches = heard.notes.map((n) => n.midi).sort((a, b) => a - b);
  const typical = hz(pitches[pitches.length >> 1]);
  // Down to little more than the fundamental, so each vibration has one clear top.
  const a = new LowPass(typical * 1.6);
  const b = new LowPass(typical * 1.6);
  const smooth = take.map((v) => b.next(a.next(v)));
  const covered = heard.hits.map((h) => [h.time - 0.014, Math.min(h.end, h.time + 0.1) + 0.008]);

  const marks: Mark[] = [];
  const periodAt = (sample: number): number | null => {
    const f = Math.round((sample / RATE) * FRAMES);
    for (const d of [0, -1, 1, -2, 2]) {
      const m = heard.line[f + d]?.midi;
      if (m != null) return RATE / hz(m);
    }
    return null;
  };
  let i = 0;
  while (i < take.length) {
    const period = periodAt(i);
    if (period === null) {
      i += RATE / FRAMES;
      continue;
    }
    // A new stretch of voice: start at its first top, then walk from top to top.
    let at = topOf(smooth, i, i + period);
    for (;;) {
      const p = periodAt(at);
      if (p === null || at + p * 1.3 >= take.length) break;
      const t = at / RATE;
      marks.push({ at, period: p, clean: !covered.some(([from, to]) => t > from && t < to) });
      const next = topOf(smooth, at + p * 0.78, at + p * 1.22);
      at = next > at ? next : at + p;
    }
    i = at + period;
  }
  if (marks.length < 8) return null;

  const notes = heard.notes.map((n) => {
    let sum = 0;
    let count = 0;
    for (const m of marks) {
      const t = m.at / RATE;
      if (!m.clean || t < n.start || t > n.end) continue;
      for (let j = Math.round(m.at - m.period / 2); j < m.at + m.period / 2; j++) {
        sum += (take[j] ?? 0) ** 2;
        count++;
      }
    }
    return { ...n, rms: count ? Math.sqrt(sum / count) : 0 };
  });
  let best = -1;
  let score = 0;
  notes.forEach((n, k) => {
    const s = Math.min(0.7, n.end - n.start) * Math.sqrt(n.rms);
    if (s > score) {
      score = s;
      best = k;
    }
  });
  if (best < 0) return null;
  return { take, marks, notes, line: heard.line, best, shift: heard.shift };
}

function topOf(x: Float32Array, from: number, to: number): number {
  let best = Math.round(from);
  for (let i = Math.round(from); i < Math.min(x.length, to); i++) if (x[i] > x[best]) best = i;
  return best;
}

const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** How loud a hummed note comes out, whatever it was recorded at. */
const LEVEL = 0.16;
/** How much of the natural drift in pitch is kept. All of it is out of tune, none is a robot. */
const DRIFT = 0.3;
const GLIDE = 0.05;

export interface SingOptions {
  attack?: number;
  release?: number;
  /** Tells copies of the same note apart, for a choir. */
  seed?: number;
}

/** Sings the notes into one track of `seconds`. Notes that touch are sung in one breath. */
export function sing(s: Singer, notes: SungNote[], seconds: number, o: SingOptions = {}): Float32Array {
  const out = new Float32Array(Math.ceil(seconds * RATE));
  const attack = o.attack ?? 0.012;
  const release = o.release ?? 0.05;
  const wander = noise((o.seed ?? 0) + 11);

  notes.forEach((n, i) => {
    const before = notes[i - 1];
    const after = notes[i + 1];
    const tied = before !== undefined && n.start - (before.start + before.seconds) < 0.02;
    const ties = after !== undefined && after.start - (n.start + n.seconds) < 0.02;
    const source = s.notes[n.from ?? -1]?.rms ? s.notes[n.from!] : s.notes[s.best];
    const hummed = source === s.notes[n.from ?? -1];
    const length = source.end - source.start;
    const end = n.start + n.seconds + (ties ? 0 : release);
    const gain = Math.min(8, LEVEL / Math.max(1e-4, source.rms)) * (0.6 + 0.4 * n.velocity);

    /** Which moment of the recording is heard `t` seconds into the note. */
    const moment = (t: number): number => {
      const head = Math.min(0.07, length * 0.35, n.seconds * 0.35);
      if (hummed) {
        if (t < head) return source.start + t;
        return source.start + head + ((t - head) / Math.max(0.01, n.seconds - head)) * (length - head);
      }
      // Held notes go back and forth over the steady middle of the best one.
      const from = source.start + length * 0.3;
      const span = Math.max(0.02, length * 0.45);
      const at = (t * 0.8 + (o.seed ?? 0) * 0.137) % (2 * span);
      return from + (at < span ? at : 2 * span - at);
    };
    const pitch = (t: number): number => {
      const heard = s.line[Math.round(moment(t) * FRAMES)]?.midi ?? source.midi;
      const drift = Math.max(-0.7, Math.min(0.7, heard - source.midi)) * DRIFT;
      const slide = tied ? (before.midi - n.midi) * (1 - smoothstep(t / GLIDE)) : 0;
      return n.midi + drift + slide;
    };

    let at = n.start * RATE;
    const stop = Math.min(out.length, end * RATE);
    while (at < stop) {
      const t = at / RATE - n.start;
      const period = RATE / hz(pitch(t));
      const mark = nearest(s.marks, moment(t) * RATE + (hummed ? 0 : wander() * RATE * 0.012));
      const inside = tied ? 1 : smoothstep(t / attack);
      const outside = ties ? 1 : 1 - smoothstep((t - n.seconds) / release);
      const g = (gain * inside * outside * period) / mark.period;
      const reach = mark.period;
      for (let j = Math.max(0, Math.ceil(at - reach)); j < Math.min(out.length, at + reach); j++) {
        const d = j - at;
        const from = mark.at + d;
        const k = Math.floor(from);
        const f = from - k;
        const v = (s.take[k] ?? 0) * (1 - f) + (s.take[k + 1] ?? 0) * f;
        out[j] += v * g * (0.5 + 0.5 * Math.cos((Math.PI * d) / reach));
      }
      at += period;
    }
  });
  return out;
}

/**
 * The vibration to use for a moment of the recording. Where a tap covers the voice, the clean
 * voice beside it is played backwards into the gap, which the ear takes for the real thing.
 */
function nearest(marks: Mark[], at: number): Mark {
  const near = closestClean(marks, at);
  if (!near) return marks[indexOf(marks, at)];
  const away = near.at - at;
  if (Math.abs(away) < near.period * 1.5) return near;
  return closestClean(marks, near.at + away) ?? near;
}

function indexOf(marks: Mark[], at: number): number {
  let lo = 0;
  let hi = marks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid].at < at) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function closestClean(marks: Mark[], at: number): Mark | null {
  const start = indexOf(marks, at);
  let below = start;
  let above = start;
  while (below >= 0 && !(marks[below].clean && marks[below].at <= at)) below--;
  while (above < marks.length && !(marks[above].clean && marks[above].at >= at)) above++;
  const a = marks[below];
  const b = marks[above];
  if (!a || !b) return a ?? b ?? null;
  return at - a.at < b.at - at ? a : b;
}

/** Brings out the overtones a closed mouth keeps in. They are made from the voice, so they follow it. */
export function shine(x: Float32Array): Float32Array {
  const under = new LowPass(750, 0.6);
  const under2 = new LowPass(1700, 0.6);
  const over = new LowPass(9000, 0.6);
  return x.map((v) => {
    const bent = Math.tanh(v * 7 + 0.5) - 0.462;
    const upper = bent - under.next(bent);
    const again = Math.tanh(upper * 9 + 0.4) - 0.38;
    return v + 0.25 * upper + 0.05 * over.next(again - under2.next(again));
  });
}

/** A bass out of a hum: sung two octaves up for a quarter of the time, then slowed to a quarter. */
export function singLow(s: Singer, midi: number, seconds: number): Float32Array {
  let up = 24;
  while (hz(midi + up) > 420) up -= 12;
  const slow = 2 ** (up / 12);
  const short = sing(s, [{ start: 0, seconds: seconds / slow, midi: midi + up, velocity: 1 }], (seconds + 0.12) / slow, {
    attack: 0.012 / slow,
    release: 0.09 / slow,
  });
  const low = stretchTape(short, 1 / slow);
  const tone = new LowPass(900);
  return low.map((v) => tone.next(Math.tanh(v * 5) * 0.4));
}
