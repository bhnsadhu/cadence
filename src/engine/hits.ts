import { fft, hann, median, percentile } from "./dsp";
import type { HeardNote } from "./notes";
import type { DrumKind } from "./types";

const SIZE = 1024;
const HOP = 256;
/** Band edges in Hz. A thud lives in the first few, a click in the last few. */
const EDGES = [35, 90, 160, 280, 500, 900, 1600, 2800, 5000, 9000, 16000];
const BANDS = EDGES.length - 1;

export interface HeardHit {
  /** Seconds from the start of the recording. */
  time: number;
  /** When it has died away. */
  end: number;
  /** Energy of the hit itself, with whatever was already sounding taken out. */
  energy: number;
  /** How bright it is: the energy-weighted middle of its spectrum, in octaves above 35 Hz. */
  brightness: number;
  /** Share of the energy under 160 Hz. */
  thud: number;
  /** Seconds until most of the energy is gone. */
  ring: number;
}

/**
 * Finds taps, claps and beatboxed drums. A hit is energy that arrives suddenly and leaves
 * again. A sung note arrives and stays, so it has no spike above both its shoulders, however
 * loud it starts. The consonants of a sung line do spike, but far more quietly than the voice
 * around them, which is why hits are weighed against the voice.
 */
export function findHits(x: Float32Array, sampleRate: number, notes: HeardNote[]): HeardHit[] {
  const { energy, frames } = bandEnergies(x, sampleRate);
  if (frames < 8) return [];
  const rate = sampleRate / HOP;
  const before = [Math.round(0.03 * rate), Math.round(0.014 * rate)];
  const after = [Math.round(0.06 * rate), Math.round(0.13 * rate)];

  const singing = notes.reduce((s, n) => s + n.end - n.start, 0) >= MIN_SINGING;
  const voice = singing ? voiceProfile(energy, frames, rate, notes) : null;

  const spikes = new Float64Array(frames);
  const parts = new Float64Array(frames * BANDS);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < BANDS; b++) {
      let pre = 0;
      for (let j = Math.max(0, f - before[0]); j <= f - before[1]; j++) pre = Math.max(pre, energy[j * BANDS + b]);
      let post = Infinity;
      for (let j = f + after[0]; j <= Math.min(frames - 1, f + after[1]); j++) post = Math.min(post, energy[j * BANDS + b]);
      if (post === Infinity) post = 0;
      // What the voice does in this band anyway doesn't count.
      const spike = Math.max(0, energy[f * BANDS + b] - Math.max(pre, post) * 1.6 - (voice?.usual[b] ?? 0));
      parts[f * BANDS + b] = spike;
      spikes[f] += spike;
    }
  }

  const loudest = Math.max(...spikes);
  if (loudest <= 0) return [];
  const threshold = voice ? voice.total * 0.05 : Math.max(loudest * 0.012, percentile(spikes, 50) * 12, 1e-7);
  const reach = Math.round(0.035 * rate);
  const out: HeardHit[] = [];
  for (let f = 0; f < frames; f++) {
    if (spikes[f] < threshold) continue;
    let highest = true;
    for (let j = Math.max(0, f - reach); j <= Math.min(frames - 1, f + reach); j++) {
      if (spikes[j] > spikes[f] || (spikes[j] === spikes[f] && j < f)) highest = false;
    }
    if (!highest) continue;
    if (voice && !standsOut(parts.subarray(f * BANDS, (f + 1) * BANDS), voice.total)) continue;
    out.push(describe(x, sampleRate, f, energy, parts, frames));
  }
  const merged = mergeDoubles(out);
  // Nobody taps along once or twice in eight seconds. A lone hit in a hum is a stray syllable.
  return voice && merged.length < 3 ? [] : merged;
}

/** A mouth snare goes "pf-ka" and a dropped pen bounces. Nobody plays two hits that close. */
function mergeDoubles(hits: HeardHit[]): HeardHit[] {
  const CLOSEST = 0.07;
  const out: HeardHit[] = [];
  for (const h of hits) {
    const last = out.at(-1);
    if (!last || h.time - last.time >= CLOSEST) {
      out.push({ ...h });
      continue;
    }
    const share = h.energy / (h.energy + last.energy);
    last.brightness += (h.brightness - last.brightness) * share;
    last.thud += (h.thud - last.thud) * share;
    last.energy = Math.max(last.energy, h.energy);
    last.end = Math.max(last.end, h.end);
    last.ring = last.end - last.time;
  }
  return out;
}

/** Less singing than this and the pitched bits are just the tone of a drum sound. */
export const MIN_SINGING = 0.6;

interface Voice {
  /** The most each band usually carries while a note is held. */
  usual: number[];
  /** Typical energy of a held note. */
  total: number;
}

function voiceProfile(energy: Float64Array, frames: number, rate: number, notes: HeardNote[]): Voice {
  const held: number[][] = Array.from({ length: BANDS }, () => []);
  const totals: number[] = [];
  for (const n of notes) {
    for (let f = Math.max(0, Math.round(n.start * rate)); f < Math.min(frames, n.end * rate); f++) {
      let e = 0;
      for (let b = 0; b < BANDS; b++) {
        held[b].push(energy[f * BANDS + b]);
        e += energy[f * BANDS + b];
      }
      totals.push(e);
    }
  }
  return { usual: held.map((h) => percentile(h, 90)), total: Math.max(1e-12, median(totals)) };
}

/**
 * Tells a tap from a syllable. Both spike, but a tap also lands below and above the range of
 * the voice, and in more bands at once. The weights come from a logistic fit on 36 recordings
 * of people humming, with and without real drum sounds mixed in: about one false hit in two
 * takes, while 85 to 99% of drums as loud as the voice get through.
 */
function standsOut(spike: Float64Array, voice: number): boolean {
  let low = 0;
  let mid = 0;
  let high = 0;
  let bands = 0;
  for (let b = 0; b < BANDS; b++) {
    const e = spike[b] / voice;
    if (e > 0.02) bands++;
    if (EDGES[b + 1] <= 160) low += e;
    else if (EDGES[b] >= 2800) high += e;
    else mid += e;
  }
  const size = (e: number) => Math.log10(e + 0.003);
  return 12.6 + 3.5 * size(low) + 1.15 * size(mid) + 2.2 * size(high) + 0.32 * bands > 0.5;
}

function describe(
  x: Float32Array,
  sampleRate: number,
  frame: number,
  energy: Float64Array,
  parts: Float64Array,
  frames: number,
): HeardHit {
  let total = 0;
  let middle = 0;
  let low = 0;
  let strongest = 0;
  for (let b = 0; b < BANDS; b++) {
    const e = parts[frame * BANDS + b];
    total += e;
    middle += e * Math.log2(Math.sqrt(EDGES[b] * EDGES[b + 1]) / EDGES[0]);
    if (EDGES[b + 1] <= 160) low += e;
    if (e > parts[frame * BANDS + strongest]) strongest = b;
  }
  const time = attackTime(x, sampleRate, (frame * HOP + SIZE / 2) / sampleRate);
  // Follow the band the hit is strongest in until it has dropped by 20 dB.
  const peak = energy[frame * BANDS + strongest];
  let f = frame;
  const limit = Math.min(frames - 1, frame + Math.round((0.5 * sampleRate) / HOP));
  while (f < limit && energy[f * BANDS + strongest] > peak * 0.01) f++;
  const end = (f * HOP + SIZE / 2) / sampleRate;
  return { time, end, energy: total, brightness: total > 0 ? middle / total : 0, thud: total > 0 ? low / total : 0, ring: end - time };
}

/** Pins the hit to the moment its attack starts, to about a millisecond. */
function attackTime(x: Float32Array, sampleRate: number, near: number): number {
  const from = Math.max(1, Math.round((near - 0.03) * sampleRate));
  const to = Math.min(x.length, Math.round((near + 0.014) * sampleRate));
  const block = Math.max(1, Math.round(0.001 * sampleRate));
  const jumps: number[] = [];
  for (let i = from; i + block <= to; i += block) {
    let s = 0;
    // Differences instead of samples, so a loud hum underneath doesn't hide the attack.
    for (let j = i; j < i + block; j++) s += (x[j] - x[j - 1]) ** 2;
    jumps.push(s);
  }
  const top = Math.max(...jumps);
  const quiet = percentile(jumps.slice(0, Math.max(4, Math.floor(jumps.length / 3))), 50);
  const at = jumps.findIndex((v) => v > quiet + (top - quiet) * 0.12);
  return at < 0 ? near : (from + at * block) / sampleRate;
}

function bandEnergies(x: Float32Array, sampleRate: number) {
  const win = hann(SIZE);
  const frames = Math.max(0, Math.floor((x.length - SIZE) / HOP) + 1);
  const energy = new Float64Array(frames * BANDS);
  const bandOf = new Int8Array(SIZE / 2 + 1).fill(-1);
  for (let k = 1; k <= SIZE / 2; k++) {
    const hz = (k * sampleRate) / SIZE;
    for (let b = 0; b < BANDS; b++) if (hz >= EDGES[b] && hz < EDGES[b + 1]) bandOf[k] = b;
  }
  const re = new Float64Array(SIZE);
  const im = new Float64Array(SIZE);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < SIZE; i++) {
      re[i] = x[f * HOP + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k <= SIZE / 2; k++) {
      if (bandOf[k] < 0) continue;
      energy[f * BANDS + bandOf[k]] += (re[k] * re[k] + im[k] * im[k]) / (SIZE * SIZE);
    }
  }
  return { energy, frames };
}

type Basic = "kick" | "snare" | "hat";
const KINDS: Basic[] = ["kick", "snare", "hat"];

/** Usual brightness of each drum, measured on 555 beatboxed kicks, snares, claps and hats. */
const USUAL: Record<Basic, { middle: number; spread: number }> = {
  kick: { middle: 2.6, spread: 0.7 },
  snare: { middle: 4.1, spread: 1.1 },
  hat: { middle: 7.6, spread: 1.1 },
};
/** How much one person's kicks differ from each other. */
const WOBBLE = 0.45;

/** How likely each drum is on each 16th of a bar, as a logarithm. */
function habit(kind: Basic, step: number): number {
  const s = ((step % 16) + 16) % 16;
  if (kind === "kick") return Math.log(s === 0 ? 0.16 : s === 8 ? 0.12 : s % 4 === 0 ? 0.05 : s % 2 === 0 ? 0.07 : 0.05);
  if (kind === "snare") return Math.log(s === 4 || s === 12 ? 0.27 : s % 8 === 0 ? 0.02 : 0.035);
  return Math.log(s % 2 === 0 ? 0.075 : 0.05);
}

/**
 * Decides which drum each hit should be, from how bright it sounds and where it lands in the
 * bar. When every hit sounds alike, like knocking on one spot of a desk, the place in the bar
 * decides alone. The score says how well the bar line fits, for comparing bar lines.
 */
export function nameHits(hits: HeardHit[], steps: number[]): { kinds: DrumKind[]; score: number } {
  const n = hits.length;
  if (n === 0) return { kinds: [], score: 0 };
  const bright = hits.map((h) => h.brightness);
  const order = bright.map((_, i) => i).sort((a, b) => bright[a] - bright[b]);

  // Running sums, so any stretch of the sorted hits can be scored at once.
  const sum = [0];
  const squares = [0];
  const places = KINDS.map(() => [0]);
  for (const i of order) {
    sum.push(sum.at(-1)! + bright[i]);
    squares.push(squares.at(-1)! + bright[i] ** 2);
    KINDS.forEach((k, j) => places[j].push(places[j].at(-1)! + habit(k, steps[i])));
  }
  const PRICE = 3;
  const group = (k: number, from: number, to: number) => {
    const count = to - from;
    if (count === 0) return 0;
    const { middle, spread } = USUAL[KINDS[k]];
    const mean = (sum[to] - sum[from]) / count;
    const around = squares[to] - squares[from] - count * mean * mean;
    return (
      -0.5 * (around / WOBBLE ** 2 + ((mean - middle) / spread) ** 2) + places[k][to] - places[k][from] - PRICE
    );
  };

  // Darkest hits first, brightest last: try every pair of dividing lines. Some people's mouth
  // kick is brighter than their snare, so those two may also swap.
  const ORDERS = [
    [0, 1, 2],
    [1, 0, 2],
  ];
  let best = { score: -Infinity, edges: [0, 0, 0, n], kindOf: ORDERS[0] };
  for (const kindOf of ORDERS) {
    for (let a = 0; a <= n; a++) {
      for (let b = a; b <= n; b++) {
        const score = group(kindOf[0], 0, a) + group(kindOf[1], a, b) + group(kindOf[2], b, n);
        if (score > best.score) best = { score, edges: [0, a, b, n], kindOf };
      }
    }
  }
  const means = [0, 1, 2].map((g) => {
    const [from, to] = [best.edges[g], best.edges[g + 1]];
    return to > from ? { kind: KINDS[best.kindOf[g]], mean: (sum[to] - sum[from]) / (to - from) } : null;
  });
  const used = means.filter((m) => m !== null);
  if (used.length === 1) {
    return { kinds: used[0].kind === "hat" ? hits.map(() => "hat") : byPlace(hits, steps), score: 0 };
  }

  // Sounds that sit on a dividing line go wherever their place in the bar points.
  const kinds = hits.map((h, i) => {
    let kind: Basic = "kick";
    let top = -Infinity;
    for (const g of used) {
      const score = -0.5 * ((h.brightness - g.mean) / WOBBLE) ** 2 + habit(g.kind, steps[i]);
      if (score > top) {
        top = score;
        kind = g.kind;
      }
    }
    return kind;
  });
  return { kinds, score: best.score };
}

function byPlace(hits: HeardHit[], steps: number[]): DrumKind[] {
  const loud = percentile(hits.map((h) => h.energy), 80);
  return steps.map((s, i) => {
    const at = ((s % 16) + 16) % 16;
    if (at === 0 || at === 8) return "kick";
    if (at === 4 || at === 12) return "snare";
    return hits[i].energy > loud * 0.6 ? "kick" : "hat";
  });
}
