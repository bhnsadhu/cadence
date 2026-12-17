import { PitchDetector } from "pitchy";
import { fft, freqToMidi, hann, median } from "./dsp";
import type { DrumKind } from "./types";

/** What a single recorded sound (a Pantry item) most likely is. */
export type SoundGuess = DrumKind | "tonal";

export interface SoundProfile {
  guess: SoundGuess;
  /** A few plain words on why, shown next to the guess. */
  reason: string;
  /** Midi note the sound sits at, when it has a clear pitch. Used as the sampler root. */
  rootMidi: number | null;
}

/** Longest sound kept in the Pantry. Drums are far shorter; a held hum fits. */
export const MAX_SOUND_SECONDS = 2;

/**
 * Finds where the sound starts and ends, dropping the silence and room noise around it.
 * Returns sample offsets; the end is exclusive.
 */
export function findTrim(x: Float32Array, sampleRate: number): { start: number; end: number } {
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  if (peak === 0) return { start: 0, end: x.length };
  const win = Math.max(1, Math.round(sampleRate * 0.005));
  const env = (i: number) => {
    let m = 0;
    for (let j = i; j < Math.min(x.length, i + win); j++) m = Math.max(m, Math.abs(x[j]));
    return m;
  };
  let start = 0;
  for (let i = 0; i < x.length; i += win) {
    if (env(i) >= peak * 0.08) {
      start = i;
      break;
    }
  }
  let end = x.length;
  for (let i = x.length - win; i > start; i -= win) {
    if (env(i) >= peak * 0.03) {
      end = Math.min(x.length, i + win);
      break;
    }
  }
  // A little air before the attack and after the tail so nothing clicks.
  start = Math.max(0, start - Math.round(sampleRate * 0.004));
  end = Math.min(x.length, end + Math.round(sampleRate * 0.02));
  end = Math.min(end, start + Math.round(MAX_SOUND_SECONDS * sampleRate));
  return { start, end };
}

/** Peak levels in `count` equal slices, 0..1, for drawing a small waveform. */
export function peaks(x: ArrayLike<number>, count: number): number[] {
  const out: number[] = [];
  let max = 0;
  for (let i = 0; i < x.length; i++) max = Math.max(max, Math.abs(x[i]));
  const size = x.length / count;
  for (let c = 0; c < count; c++) {
    let m = 0;
    const a = Math.floor(c * size);
    const b = Math.max(a + 1, Math.floor((c + 1) * size));
    for (let i = a; i < b && i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
    out.push(max > 0 ? m / max : 0);
  }
  return out;
}

/**
 * Says whether a short recorded sound plays best as a kick, snare, hat or open hat,
 * or as a pitched instrument. Uses brightness right after the attack, how long the
 * sound rings and whether it holds a steady pitch.
 */
export function profileSound(x: Float32Array, sampleRate: number): SoundProfile {
  const seconds = x.length / sampleRate;
  const centroid = attackCentroid(x, sampleRate);
  const ring = ringSeconds(x, sampleRate);
  const pitch = steadyPitch(x, sampleRate);

  if (pitch !== null && ring >= 0.22) {
    return { guess: "tonal", reason: "held tone, plays as notes", rootMidi: pitch };
  }
  if (centroid < 900) {
    return { guess: "kick", reason: ring > 0.15 ? "low thump, long body" : "low thump", rootMidi: pitch };
  }
  if (centroid > 4500) {
    return ring > 0.18 || seconds > 0.45
      ? { guess: "openhat", reason: "bright hiss that rings", rootMidi: null }
      : { guess: "hat", reason: "short bright tick", rootMidi: null };
  }
  return { guess: "snare", reason: ring > 0.12 ? "sharp hit, bright ring" : "sharp crack", rootMidi: pitch };
}

/** Spectral centroid, Hz, over the first 40 ms after the loudest point. */
function attackCentroid(x: Float32Array, sampleRate: number): number {
  const size = 2048;
  let at = 0;
  let peak = 0;
  for (let i = 0; i < x.length; i++) {
    if (Math.abs(x[i]) > peak) {
      peak = Math.abs(x[i]);
      at = i;
    }
  }
  const start = Math.max(0, at - Math.round(sampleRate * 0.005));
  const len = Math.min(size, Math.round(sampleRate * 0.04));
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const w = hann(len);
  for (let i = 0; i < len && start + i < x.length; i++) re[i] = x[start + i] * w[i];
  fft(re, im);
  let num = 0;
  let den = 0;
  for (let k = 1; k <= size / 2; k++) {
    const m = Math.hypot(re[k], im[k]);
    num += m * ((k * sampleRate) / size);
    den += m;
  }
  return den > 0 ? num / den : 0;
}

/** How long the sound stays above a quarter of its peak level, in seconds. */
function ringSeconds(x: Float32Array, sampleRate: number): number {
  const win = Math.max(1, Math.round(sampleRate * 0.01));
  const levels: number[] = [];
  for (let i = 0; i + win <= x.length; i += win) {
    let s = 0;
    for (let j = i; j < i + win; j++) s += x[j] * x[j];
    levels.push(Math.sqrt(s / win));
  }
  if (levels.length === 0) return 0;
  const top = Math.max(...levels);
  const first = levels.findIndex((l) => l >= top * 0.25);
  let last = first;
  for (let i = levels.length - 1; i >= first; i--) {
    if (levels[i] >= top * 0.25) {
      last = i;
      break;
    }
  }
  return ((last - first + 1) * win) / sampleRate;
}

/** The midi note of a clear, steady pitch, or null for noise and hits. */
function steadyPitch(x: Float32Array, sampleRate: number): number | null {
  const size = 2048;
  if (x.length < size) return null;
  const detector = PitchDetector.forFloat32Array(size);
  const midis: number[] = [];
  let frames = 0;
  for (let i = 0; i + size <= x.length; i += size / 2) {
    frames++;
    const [hz, clarity] = detector.findPitch(x.subarray(i, i + size), sampleRate);
    if (clarity >= 0.9 && hz >= 60 && hz <= 1400) midis.push(freqToMidi(hz));
  }
  if (midis.length < 3 || midis.length < frames * 0.5) return null;
  return Math.round(median(midis));
}
