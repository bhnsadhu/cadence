import { findTrim, peaks, profileSound, type SoundProfile } from "../engine/sound";
import type { DrumKind } from "../engine/types";
import { DRUM_COLOR, LAYER_COLOR, newId } from "./beat";

export type SoundUse = DrumKind | "melody";

/** A sound the user recorded and kept: a cup hit, a desk knock, a hummed "ooh". */
export interface PantrySound {
  id: string;
  name: string;
  createdAt: number;
  sampleRate: number;
  /** The whole recording. The trim picks the part that plays. */
  samples: Float32Array;
  trim: { start: number; end: number };
  profile: SoundProfile;
  useAs: SoundUse;
  /** Semitones, -12..12. */
  pitch: number;
  /** Reverb send, 0..1. */
  room: number;
}

export const USE_LABEL: Record<SoundUse, string> = {
  kick: "Kick",
  snare: "Snare",
  hat: "Hat",
  openhat: "Open hat",
  melody: "Melody",
};

export function colorOf(s: Pick<PantrySound, "useAs">): string {
  return s.useAs === "melody" ? LAYER_COLOR.melody : DRUM_COLOR[s.useAs];
}

const GUESS_NAME: Record<SoundProfile["guess"], string> = {
  kick: "Thump",
  snare: "Hit",
  hat: "Click",
  openhat: "Hiss",
  tonal: "Hum",
};

/** Turns a fresh recording into a Pantry sound with a trim, a guess and a name. */
export function makeSound(samples: Float32Array, sampleRate: number, taken: string[]): PantrySound {
  const trim = findTrim(samples, sampleRate);
  const profile = profileSound(samples.subarray(trim.start, trim.end), sampleRate);
  const base = GUESS_NAME[profile.guess];
  let name = base;
  for (let n = 2; taken.includes(name); n++) name = `${base} ${n}`;
  return {
    id: newId(),
    name,
    createdAt: Date.now(),
    sampleRate,
    samples,
    trim,
    profile,
    useAs: profile.guess === "tonal" ? "melody" : profile.guess,
    pitch: 0,
    room: profile.guess === "tonal" ? 0.35 : 0.15,
  };
}

export function trimmed(s: PantrySound): Float32Array {
  return s.samples.subarray(s.trim.start, s.trim.end);
}

export function seconds(s: PantrySound): number {
  return (s.trim.end - s.trim.start) / s.sampleRate;
}

/** Re-reads the guess after the trim moves, since the attack may have changed. */
export function retrim(s: PantrySound, start: number, end: number): PantrySound {
  const a = Math.max(0, Math.min(start, s.samples.length - 1));
  const b = Math.max(a + Math.round(s.sampleRate * 0.02), Math.min(end, s.samples.length));
  const profile = profileSound(s.samples.subarray(a, b), s.sampleRate);
  return { ...s, trim: { start: a, end: b }, profile };
}

const peakCache = new WeakMap<Float32Array, Map<string, number[]>>();

/** Cached waveform overview of the playing part of a sound. */
export function soundPeaks(s: PantrySound, count: number, whole = false): number[] {
  let byKey = peakCache.get(s.samples);
  if (!byKey) {
    byKey = new Map();
    peakCache.set(s.samples, byKey);
  }
  const key = whole ? `w${count}` : `${s.trim.start}:${s.trim.end}:${count}`;
  let p = byKey.get(key);
  if (!p) {
    p = peaks(whole ? s.samples : trimmed(s), count);
    byKey.set(key, p);
  }
  return p;
}
