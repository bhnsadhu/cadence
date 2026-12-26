import { fft, freqToMidi, highpass, rms } from "./dsp";

/** Frames are 10 ms apart. */
export const FRAME_RATE = 100;

const LOWEST_HZ = 70;
const HIGHEST_HZ = 1000;
const WINDOW_SECONDS = 0.046;

export interface PitchFrame {
  /** Seconds from the start of the recording. */
  t: number;
  /** Fractional midi note, or null when the frame has no clear pitch. */
  midi: number | null;
  /** RMS level of the frame. */
  level: number;
}

interface Candidate {
  midi: number;
  clarity: number;
}

/**
 * Follows the pitch of a voice through a recording.
 *
 * Each frame offers a few possible pitches, and the smoothest path through them wins. Picking
 * the best pitch frame by frame instead makes a hum jump an octave down whenever a syllable
 * is a little rough.
 */
export function trackPitch(input: Float32Array, sampleRate: number, gate: number): PitchFrame[] {
  const { samples, rate } = decimate(input, sampleRate);
  const x = highpass(samples, rate, LOWEST_HZ);
  const size = Math.round(WINDOW_SECONDS * rate);
  const fftSize = 2 ** Math.ceil(Math.log2(size * 2));
  const hop = rate / FRAME_RATE;
  const count = Math.max(0, Math.floor((x.length - size) / hop) + 1);

  const levels: number[] = [];
  const candidates: Candidate[][] = [];
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  for (let f = 0; f < count; f++) {
    const at = Math.round(f * hop);
    const level = rms(x, at, size);
    levels.push(level);
    candidates.push(level < gate ? [] : pitchCandidates(x, at, size, rate, re, im));
  }

  const path = smoothestPath(candidates);
  return path.map((midi, f) => ({ t: (Math.round(f * hop) + size / 2) / rate, midi, level: levels[f] }));
}

/** Averages neighbouring samples down to about 11 kHz, which is plenty for a voice's pitch. */
function decimate(x: Float32Array, sampleRate: number): { samples: Float32Array; rate: number } {
  const factor = Math.max(1, Math.round(sampleRate / 11025));
  if (factor === 1) return { samples: x, rate: sampleRate };
  const out = new Float32Array(Math.floor(x.length / factor));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    for (let j = 0; j < factor; j++) s += x[i * factor + j];
    out[i] = s / factor;
  }
  return { samples: out, rate: sampleRate / factor };
}

/** Peaks of the normalized square difference function (McLeod and Wyvill's pitch method). */
function pitchCandidates(
  x: Float32Array,
  at: number,
  size: number,
  rate: number,
  re: Float64Array,
  im: Float64Array,
): Candidate[] {
  const n = re.length;
  re.fill(0);
  im.fill(0);
  let mean = 0;
  for (let i = 0; i < size; i++) mean += x[at + i];
  mean /= size;
  for (let i = 0; i < size; i++) re[i] = x[at + i] - mean;
  const square = new Float64Array(size);
  let energy = 0;
  for (let i = 0; i < size; i++) {
    square[i] = re[i] * re[i];
    energy += square[i];
  }
  // Autocorrelation through the power spectrum.
  fft(re, im);
  for (let i = 0; i < n; i++) {
    re[i] = re[i] * re[i] + im[i] * im[i];
    im[i] = 0;
  }
  fft(re, im);

  const maxLag = Math.min(size - 2, Math.ceil(rate / LOWEST_HZ));
  const nsdf = new Float64Array(maxLag + 2);
  let m = 2 * energy;
  for (let lag = 0; lag <= maxLag + 1; lag++) {
    if (lag > 0) m -= square[lag - 1] + square[size - lag];
    nsdf[lag] = m > 1e-12 ? (2 * re[lag]) / n / m : 0;
  }

  // Skip the slope down from lag zero, then keep the top of every hump.
  const minLag = Math.max(2, Math.floor(rate / HIGHEST_HZ));
  let lag = 1;
  while (lag <= maxLag && nsdf[lag] > 0) lag++;
  if (lag > maxLag) for (lag = 1; lag <= maxLag && nsdf[lag + 1] < nsdf[lag]; ) lag++;
  const out: Candidate[] = [];
  for (lag = Math.max(lag, minLag); lag <= maxLag; lag++) {
    if (nsdf[lag] < 0.4 || nsdf[lag] < nsdf[lag - 1] || nsdf[lag] <= nsdf[lag + 1]) continue;
    const [a, b, c] = [nsdf[lag - 1], nsdf[lag], nsdf[lag + 1]];
    const shift = (a - c) / (2 * (a - 2 * b + c) || -1);
    out.push({ midi: freqToMidi(rate / (lag + shift)), clarity: Math.min(1, b - ((a - c) * shift) / 4) });
  }
  return out.sort((p, q) => q.clarity - p.clarity).slice(0, 6);
}

/** Viterbi search. State -1 stands for "no pitch here". */
function smoothestPath(frames: Candidate[][]): (number | null)[] {
  const START_OR_STOP = 2.5;
  let costs = [0];
  let previous: Candidate[] = [];
  const back: number[][] = [];
  for (const cands of frames) {
    const clearest = Math.max(0, ...cands.map((c) => c.clarity));
    // Of several equally clear pitches the highest is the real one; the rest are its undertones.
    const top = Math.max(0, ...cands.filter((c) => c.clarity > clearest - 0.12).map((c) => c.midi));
    // Slot 0 is silence, slot i + 1 is candidate i.
    const next = new Array<number>(cands.length + 1).fill(Infinity);
    const from = new Array<number>(cands.length + 1).fill(0);
    for (let to = 0; to <= cands.length; to++) {
      const own =
        to === 0
          ? 9 * Math.max(0, clearest - 0.72)
          : 9 * (clearest - cands[to - 1].clarity) +
            9 * Math.max(0, 0.72 - cands[to - 1].clarity) +
            0.06 * Math.max(0, top - cands[to - 1].midi);
      for (let s = 0; s < costs.length; s++) {
        let move = 0;
        if (s === 0 !== (to === 0)) move = START_OR_STOP;
        else if (s > 0) {
          const leap = Math.abs(previous[s - 1].midi - cands[to - 1].midi);
          move = leap < 1.5 ? leap * 0.3 : 2 + leap * 0.15;
        }
        const total = costs[s] + move + own;
        if (total < next[to]) {
          next[to] = total;
          from[to] = s;
        }
      }
    }
    back.push(from);
    costs = next;
    previous = cands;
  }

  const out = new Array<number | null>(frames.length).fill(null);
  let state = costs.indexOf(Math.min(...costs));
  for (let f = frames.length - 1; f >= 0; f--) {
    out[f] = state === 0 ? null : frames[f][state - 1].midi;
    state = back[f][state];
  }
  return out;
}
