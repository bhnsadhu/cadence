import { fft, hann, highpass } from "../engine/dsp";
import type { DrumKind, Heard } from "../engine/types";
import { RATE } from "./synth";

/** A single tap, snap or knock, cut out of the recording and cleaned. */
export interface OwnSound {
  samples: Float32Array;
  /** Where its energy sits, in Hz. */
  brightness: number;
  /** Which heard hit it was cut from. */
  from: number;
}

const LONGEST = 0.32;
const SIZE = 2048;
const HOP = 256;

/** The best example of each sound the user made. `take` is the recording at RATE. */
export function cutSounds(take: Float32Array, heard: Pick<Heard, "hits" | "line">): Partial<Record<DrumKind, OwnSound>> {
  const out: Partial<Record<DrumKind, OwnSound>> = {};
  const best: Partial<Record<DrumKind, number>> = {};
  heard.hits.forEach((h, i) => {
    const next = heard.hits[i + 1]?.time ?? Infinity;
    // Loud, with room to ring, and not on top of a hum if there is a choice.
    const room = Math.min(1, (next - h.time) / 0.25);
    const hummed = heard.line.slice(Math.round(h.time * 100), Math.round(h.time * 100) + 8).some((f) => f.midi !== null);
    const score = h.velocity * (0.4 + 0.6 * room) * (hummed ? 0.75 : 1);
    if (score > (best[h.kind] ?? 0)) {
      best[h.kind] = score;
      out[h.kind] = cutHit(take, heard, i);
    }
  });
  return out;
}

export function cutHit(take: Float32Array, heard: Pick<Heard, "hits">, index: number): OwnSound {
  const hit = heard.hits[index];
  const next = heard.hits[index + 1]?.time ?? take.length / RATE;
  const start = Math.max(0, Math.round((hit.time - 0.003) * RATE));
  const end = Math.min(take.length, Math.round(Math.min(hit.end + 0.09, hit.time + LONGEST, next - 0.008) * RATE));
  const clean = withoutHum(take, start, Math.max(start + 400, end));
  const brightness = centroid(clean);
  // Under a bright sound there is only rumble.
  const floor = Math.min(400, Math.max(45, brightness * 0.12));
  return { samples: finish(highpass(clean, RATE, floor)), brightness, from: index };
}

/**
 * Takes a hum out from under a tap. In a picture of the sound a hum is a stack of level lines
 * and a tap is an upright one, so each point is kept as far as it belongs to something upright.
 */
function withoutHum(take: Float32Array, start: number, end: number): Float32Array {
  const window = hann(SIZE);
  const margin = Math.round(0.26 * RATE);
  const first = start - margin;
  const count = Math.ceil((end - start + 2 * margin) / HOP);
  const bins = SIZE / 2 + 1;
  const re: Float64Array[] = [];
  const im: Float64Array[] = [];
  const size: Float64Array[] = [];
  for (let n = 0; n < count; n++) {
    const a = new Float64Array(SIZE);
    const b = new Float64Array(SIZE);
    const at = first + n * HOP - SIZE / 2;
    for (let i = 0; i < SIZE; i++) a[i] = (take[at + i] ?? 0) * window[i];
    fft(a, b);
    re.push(a);
    im.push(b);
    size.push(Float64Array.from({ length: bins }, (_, k) => Math.hypot(a[k], b[k])));
  }

  const length = end - start;
  const out = new Float64Array(length);
  const weight = new Float64Array(length);
  const LONG = 20; // frames each way: what lasts longer than about 0.12 s is not a tap
  const WIDE = 14; // bins each way
  const near = new Float64Array(LONG + WIDE + 2);
  for (let n = 0; n < count; n++) {
    const at = first + n * HOP - SIZE / 2 - start;
    if (at + SIZE <= 0 || at >= length) continue;
    const a = re[n];
    const b = im[n];
    for (let k = 0; k < bins; k++) {
      // Every other neighbour is enough for a middle value.
      let c = 0;
      for (let m = n - LONG; m <= n + LONG; m += 2) if (m >= 0 && m < count) near[c++] = size[m][k];
      const level = middleOf(near, c);
      c = 0;
      for (let j = k - WIDE; j <= k + WIDE; j += 2) if (j >= 0 && j < bins) near[c++] = size[n][j];
      const upright = middleOf(near, c);
      const keep = upright ** 2 / (upright ** 2 + (2.2 * level) ** 2 + 1e-18);
      a[k] *= keep;
      b[k] *= keep;
      if (k > 0 && k < SIZE / 2) {
        a[SIZE - k] = a[k];
        b[SIZE - k] = -b[k];
      }
    }
    fft(b, a); // with its parts swapped, the transform runs backwards
    for (let i = Math.max(0, -at); i < SIZE && at + i < length; i++) {
      out[at + i] += (a[i] / SIZE) * window[i];
      weight[at + i] += window[i] ** 2;
    }
  }
  return Float32Array.from(out, (v, i) => v / Math.max(1e-3, weight[i]));
}

/** Median of the first `n` values. Sorts them in place, which for a couple of dozen is quickest. */
function middleOf(x: Float64Array, n: number): number {
  for (let i = 1; i < n; i++) {
    const v = x[i];
    let j = i - 1;
    while (j >= 0 && x[j] > v) {
      x[j + 1] = x[j];
      j--;
    }
    x[j + 1] = v;
  }
  return x[n >> 1];
}

/** Starts right at the hit, fades to nothing and comes out at full level. */
function finish(x: Float32Array): Float32Array {
  let top = 0;
  for (const v of x) top = Math.max(top, Math.abs(v));
  if (top === 0) return x;
  let first = 0;
  while (Math.abs(x[first]) < top * 0.08) first++;
  const from = Math.max(0, first - 40);
  const length = x.length - from;
  const fade = Math.min(length * 0.5, 0.05 * RATE);
  return Float32Array.from({ length }, (_, i) => {
    const open = Math.min(1, i / 20);
    const close = Math.min(1, (length - i) / fade);
    return ((x[from + i] * 0.9) / top) * open * close * close;
  });
}

export function centroid(x: Float32Array): number {
  const size = 2048;
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const window = hann(size);
  for (let i = 0; i < size; i++) re[i] = (x[i] ?? 0) * (i < size / 2 ? 1 : window[i]);
  fft(re, im);
  let sum = 0;
  let total = 0;
  for (let k = 1; k < size / 2; k++) {
    const p = re[k] ** 2 + im[k] ** 2;
    sum += (k * RATE * p) / size;
    total += p;
  }
  return total > 0 ? sum / total : 0;
}
