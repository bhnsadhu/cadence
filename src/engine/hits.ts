import { fft, hann, median, percentile } from "./dsp";
import type { HeardNote } from "./notes";
import type { KitKind } from "./types";

/** About 23 ms, whatever the microphone's sample rate. Headsets often record at 16 kHz. */
const windowFor = (sampleRate: number) => 2 ** Math.round(Math.log2(sampleRate * 0.0232));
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
 * loud it starts.
 */
export function findHits(x: Float32Array, sampleRate: number, notes: HeardNote[]): HeardHit[] {
  const singing = notes.reduce((s, n) => s + n.end - n.start, 0) >= MIN_SINGING;
  const found = candidates(x, sampleRate, singing ? notes : []);
  const scores = found.map((c) => (singing ? tapScore(c.clues) : Infinity));
  // Once it's clear that someone is tapping along, believe their quieter taps too.
  const bar = scores.filter((s) => s > 2.5).length >= 3 ? 0.3 : 1.3;
  const merged = mergeDoubles(found.filter((_, i) => scores[i] > bar).map((c) => c.hit));
  // Nobody taps along once or twice in eight seconds. A lone hit in a hum is a stray syllable.
  return singing && merged.length < 3 ? [] : merged;
}

/** Less singing than this and the pitched bits are just the tone of a drum sound. */
export const MIN_SINGING = 0.6;

/** What sets a tap apart from a syllable. All on a log scale, relative to the voice. */
export interface Clues {
  /** Sudden energy below, inside and above the range of the voice. */
  low: number;
  mid: number;
  high: number;
  /** How many bands jump at once, 0 to 1. */
  bands: number;
  /** Sudden sound the voice itself doesn't predict, the click of a hit. */
  click: number;
}

/** Everything that might be a hit. While someone sings, most of these are syllables. */
export function candidates(
  x: Float32Array,
  sampleRate: number,
  notes: HeardNote[],
): { hit: HeardHit; clues: Clues }[] {
  const size = windowFor(sampleRate);
  const hop = size / 4;
  const { energy, frames } = bandEnergies(x, sampleRate, size, hop);
  if (frames < 8) return [];
  const rate = sampleRate / hop;
  const before = [Math.round(0.03 * rate), Math.round(0.014 * rate)];
  const after = [Math.round(0.06 * rate), Math.round(0.13 * rate)];
  const voice = notes.length ? voiceProfile(energy, frames, rate, notes) : null;
  const clicks = voice ? clickiness(x, sampleRate, notes) : null;

  // `sudden` is what jumped up and left again. `excess` is the part of it the voice can't explain.
  const sudden = new Float64Array(frames * BANDS);
  const excess = new Float64Array(frames * BANDS);
  const spikes = new Float64Array(frames);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < BANDS; b++) {
      let pre = 0;
      for (let j = Math.max(0, f - before[0]); j <= f - before[1]; j++) pre = Math.max(pre, energy[j * BANDS + b]);
      let post = Infinity;
      for (let j = f + after[0]; j <= Math.min(frames - 1, f + after[1]); j++) post = Math.min(post, energy[j * BANDS + b]);
      if (post === Infinity) post = 0;
      const spike = Math.max(0, energy[f * BANDS + b] - Math.max(pre, post) * 1.6);
      sudden[f * BANDS + b] = spike;
      excess[f * BANDS + b] = Math.max(0, spike - (voice?.usual[b] ?? 0));
      spikes[f] += excess[f * BANDS + b];
    }
  }

  const loudest = Math.max(...spikes);
  if (loudest <= 0) return [];
  // Hiss and rumble flicker, so without a voice a hit also has to stand out from what is always there.
  const threshold = voice ? voice.total * 0.004 : Math.max(loudest * 0.012, percentile(spikes, 50) * 12, usualEnergy(energy, frames) * 4, 1e-7);
  const reach = Math.round(0.035 * rate);
  const at = peaksOf(spikes, reach).filter((f) => spikes[f] >= threshold);
  // A tap quieter than the voice shows no excess, but its click still gives it away.
  for (const time of clicks?.moments ?? []) {
    const f = Math.min(frames - 1, Math.max(0, Math.round(time * rate - size / 2 / hop)));
    if (!at.some((o) => Math.abs(o - f) <= reach)) at.push(f);
  }
  return at
    .sort((p, q) => p - q)
    .map((f) => {
      const jump = sudden.subarray(f * BANDS, (f + 1) * BANDS);
      const spike = excess.subarray(f * BANDS, (f + 1) * BANDS);
      // A note often starts together with a tap. Judge the tap by the part that isn't the voice,
      // unless the voice covers nearly all of it.
      const own = sum(spike) > sum(jump) * 0.15 ? spike : jump;
      const hit = describe(x, sampleRate, size, f, energy, own, frames);
      return { hit, clues: weigh(spike, voice?.total ?? 1, clicks?.at(hit.time) ?? 0) };
    });
}

/** What a typical moment of the recording carries, over all bands. */
function usualEnergy(energy: Float64Array, frames: number): number {
  return median(Array.from({ length: frames }, (_, f) => sum(energy.subarray(f * BANDS, (f + 1) * BANDS))));
}

function sum(values: Float64Array): number {
  let s = 0;
  for (const v of values) s += v;
  return s;
}

/** Indexes that are the highest within `reach` on both sides. */
function peaksOf(values: ArrayLike<number>, reach: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < values.length; i++) {
    let highest = values[i] > 0;
    for (let j = Math.max(0, i - reach); highest && j <= Math.min(values.length - 1, i + reach); j++) {
      if (values[j] > values[i] || (values[j] === values[i] && j < i)) highest = false;
    }
    if (highest) out.push(i);
  }
  return out;
}

interface Voice {
  /** The most each band usually carries, from the voice or from the room. */
  usual: number[];
  /** Typical energy of a held note. */
  total: number;
}

/** The noise of a fan flickers. In eight seconds it gets this many times louder than it usually is. */
const FLICKER = 12;

function voiceProfile(energy: Float64Array, frames: number, rate: number, notes: HeardNote[]): Voice {
  const held: number[][] = Array.from({ length: BANDS }, () => []);
  const pauses: number[][] = Array.from({ length: BANDS }, () => []);
  const totals: number[] = [];
  const singing = new Uint8Array(frames);
  for (const n of notes) singing.fill(1, Math.max(0, Math.round(n.start * rate)), Math.min(frames, Math.ceil(n.end * rate)));
  for (let f = 0; f < frames; f++) {
    const bands = energy.subarray(f * BANDS, (f + 1) * BANDS);
    bands.forEach((e, b) => (singing[f] ? held : pauses)[b].push(e));
    if (singing[f]) totals.push(sum(bands));
  }
  // Pauses show what the room sounds like by itself.
  const room = pauses.map((p) => (p.length > 0.3 * rate ? median(p) * FLICKER : 0));
  return { usual: held.map((h, b) => Math.max(percentile(h, 90), room[b])), total: Math.max(1e-12, median(totals)) };
}

function weigh(spike: Float64Array, voice: number, click: number): Clues {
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
  return { low: size(low), mid: size(mid), high: size(high), bands: bands / BANDS, click };
}

/**
 * Above zero means more likely a tap than a syllable. The weights are a logistic fit on 37 recordings
 * of people humming, with real and modelled taps mixed in at three loudness levels. On hums left out of
 * the fit, 96 to 100% of finger snaps, claps and taps on desks and mugs as loud as the voice
 * score above 1.3, and no hum has three syllables that do.
 */
function tapScore(c: Clues): number {
  return 9.6 + 3.7 * c.low + 0.83 * c.mid + 0.88 * c.high + 2.8 * c.bands + 1.45 * c.click;
}

/**
 * A voice is predictable: the next sample follows from the last few milliseconds. A tap is not.
 * Fits a short linear predictor to the sound just before each moment and measures what it
 * misses, as a base-10 logarithm relative to what it usually misses while a note is held.
 */
function clickiness(
  x: Float32Array,
  sampleRate: number,
  notes: HeardNote[],
): { at: (time: number) => number; moments: number[] } {
  const ORDER = 18;
  const size = Math.round(0.03 * sampleRate);
  const hop = Math.round(0.01 * sampleRate);
  const block = Math.max(1, Math.round(0.003 * sampleRate));
  const win = hann(size);
  const missed = new Float64Array(Math.ceil(x.length / block));
  const w = new Float64Array(size);
  const r = new Float64Array(ORDER + 1);
  let a = new Float64Array(ORDER + 1);
  let b = new Float64Array(ORDER + 1);
  for (let at = size; at < x.length; at += hop) {
    for (let i = 0; i < size; i++) w[i] = x[at - size + i] * win[i];
    for (let lag = 0; lag <= ORDER; lag++) {
      let v = 0;
      for (let i = lag; i < size; i++) v += w[i] * w[i - lag];
      r[lag] = v;
    }
    r[0] = r[0] * 1.0002 + 1e-9;
    // Levinson-Durbin recursion.
    a.fill(0);
    a[0] = 1;
    let error = r[0];
    for (let i = 1; i <= ORDER; i++) {
      let k = r[i];
      for (let j = 1; j < i; j++) k += a[j] * r[i - j];
      k = -k / error;
      b.set(a);
      for (let j = 1; j < i; j++) b[j] = a[j] + k * a[i - j];
      b[i] = k;
      [a, b] = [b, a];
      error *= 1 - k * k;
    }
    for (let n = at; n < Math.min(x.length, at + hop); n++) {
      let v = 0;
      for (let j = 0; j <= ORDER; j++) v += a[j] * x[n - j];
      missed[Math.floor(n / block)] += v * v;
    }
  }
  const step = block / sampleRate;
  const held: number[] = [];
  for (const n of notes) for (let i = Math.round(n.start / step); i < Math.min(missed.length, n.end / step); i++) held.push(missed[i]);
  const usual = percentile(held, 90) + 1e-9;
  const at = (time: number) => {
    let most = 0;
    for (let i = Math.max(0, Math.floor((time - 0.012) / step)); i <= Math.min(missed.length - 1, (time + 0.018) / step); i++) {
      most = Math.max(most, missed[i]);
    }
    return Math.log10(most / usual + 0.01);
  };
  const CLEAR = 4;
  const moments = peaksOf(missed, Math.round(0.035 / step))
    .filter((i) => missed[i] > usual * CLEAR)
    .map((i) => i * step);
  return { at, moments };
}

/**
 * Whether each hit could be the end of the one before it. Some people's snare goes "pf-t", with
 * a softer second part about a tenth of a second later. Two quick taps look the same, so only the
 * tempo can tell: a tap lands on the grid.
 */
export function maybeTails(hits: HeardHit[]): boolean[] {
  const LATEST = 0.13;
  let first = hits[0];
  return hits.map((h, i) => {
    const tail = i > 0 && h.time - hits[i - 1].time < LATEST && h.energy < first.energy;
    if (!tail) first = h;
    return tail;
  });
}

/** Joins each tail to the hit it belongs to. */
export function joinTails(hits: HeardHit[], tails: boolean[]): HeardHit[] {
  const out: HeardHit[] = [];
  hits.forEach((h, i) => {
    const last = out.at(-1);
    if (last && tails[i]) {
      last.end = Math.max(last.end, h.end);
      last.ring = last.end - last.time;
    } else out.push({ ...h });
  });
  return out;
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

function describe(
  x: Float32Array,
  sampleRate: number,
  size: number,
  frame: number,
  energy: Float64Array,
  spike: Float64Array,
  frames: number,
): HeardHit {
  const hop = size / 4;
  const middleOf = (f: number) => (f * hop + size / 2) / sampleRate;
  let total = 0;
  let middle = 0;
  let low = 0;
  let strongest = 0;
  for (let b = 0; b < BANDS; b++) {
    const e = spike[b];
    total += e;
    middle += e * Math.log2(Math.sqrt(EDGES[b] * EDGES[b + 1]) / EDGES[0]);
    if (EDGES[b + 1] <= 160) low += e;
    if (e > spike[strongest]) strongest = b;
  }
  const time = attackTime(x, sampleRate, middleOf(frame));
  // Follow the band the hit is strongest in until it has dropped by 20 dB.
  const peak = energy[frame * BANDS + strongest];
  let f = frame;
  const limit = Math.min(frames - 1, frame + Math.round((0.5 * sampleRate) / hop));
  while (f < limit && energy[f * BANDS + strongest] > peak * 0.01) f++;
  const end = middleOf(f);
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
  if (jumps.length === 0) return near;
  const top = Math.max(...jumps);
  const quiet = median(jumps);
  const line = quiet + (top - quiet) * 0.12;
  // Walk back from the loudest millisecond to where the attack began. Looking forward for the
  // first loud one instead would stop at the buzz of a voice humming underneath.
  let start = jumps.indexOf(top);
  for (let i = start, below = 0; i >= 0 && below < 3; i--) {
    if (jumps[i] > line) {
      start = i;
      below = 0;
    } else below++;
  }
  return (from + start * block) / sampleRate;
}

function bandEnergies(x: Float32Array, sampleRate: number, size: number, hop: number) {
  const win = hann(size);
  const frames = Math.max(0, Math.floor((x.length - size) / hop) + 1);
  const energy = new Float64Array(frames * BANDS);
  const bandOf = new Int8Array(size / 2 + 1).fill(-1);
  for (let k = 1; k <= size / 2; k++) {
    const hz = (k * sampleRate) / size;
    for (let b = 0; b < BANDS; b++) if (hz >= EDGES[b] && hz < EDGES[b + 1]) bandOf[k] = b;
  }
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < size; i++) {
      re[i] = x[f * hop + i] * win[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 1; k <= size / 2; k++) {
      if (bandOf[k] < 0) continue;
      energy[f * BANDS + bandOf[k]] += (re[k] * re[k] + im[k] * im[k]) / (size * size);
    }
  }
  return { energy, frames };
}

type Basic = "kick" | "snare" | "hat";
const KINDS: Basic[] = ["kick", "snare", "hat"];

/**
 * Usual brightness of each drum, measured on 555 beatboxed kicks, snares, claps and hats. The
 * snare is wide because finger snaps, claps and mugs all end up there.
 */
const USUAL: Record<Basic, { middle: number; spread: number }> = {
  kick: { middle: 2.6, spread: 0.7 },
  snare: { middle: 4.4, spread: 1.4 },
  hat: { middle: 7.6, spread: 1.1 },
};
/** How much the same sound varies from one hit to the next, in octaves. */
const WOBBLE = 0.6;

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
export function nameHits(hits: HeardHit[], steps: number[]): { kinds: KitKind[]; score: number } {
  const n = hits.length;
  if (n === 0) return { kinds: [], score: 0 };
  const bright = hits.map((h) => h.brightness);
  const order = bright.map((_, i) => i).sort((a, b) => bright[a] - bright[b]);

  // Running sums, so any stretch of the sorted hits can be scored at once.
  const total = [0];
  const squares = [0];
  const places = KINDS.map(() => [0]);
  for (const i of order) {
    total.push(total.at(-1)! + bright[i]);
    squares.push(squares.at(-1)! + bright[i] ** 2);
    KINDS.forEach((k, j) => places[j].push(places[j].at(-1)! + habit(k, steps[i])));
  }
  const PRICE = 4;
  const group = (k: number, from: number, to: number) => {
    const count = to - from;
    if (count === 0) return 0;
    const { middle, spread } = USUAL[KINDS[k]];
    const mean = (total[to] - total[from]) / count;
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
    return to > from ? { kind: KINDS[best.kindOf[g]], mean: (total[to] - total[from]) / (to - from) } : null;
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

function byPlace(hits: HeardHit[], steps: number[]): KitKind[] {
  const loud = percentile(hits.map((h) => h.energy), 80);
  return steps.map((s, i) => {
    const at = ((s % 16) + 16) % 16;
    if (at === 0 || at === 8) return "kick";
    if (at === 4 || at === 12) return "snare";
    return hits[i].energy > loud * 0.6 ? "kick" : "hat";
  });
}
