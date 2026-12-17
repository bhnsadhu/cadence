/** Steps are 16th notes. A bar has 16 steps. Steps may be fractional (rolls). */
export const STEPS_PER_BAR = 16;

export type DrumKind = "kick" | "snare" | "hat" | "openhat";

export interface DrumHit {
  step: number;
  kind: DrumKind;
  /** 0..1 */
  velocity: number;
}

export interface Note {
  step: number;
  /** In steps. */
  length: number;
  midi: number;
  /** 0..1 */
  velocity: number;
}

export type Mode = "major" | "minor";

export interface Key {
  /** Pitch class of the tonic, 0 = C. */
  tonic: number;
  mode: Mode;
}

/** What the analyzer heard in a recording, already snapped to a grid. */
export interface Analysis {
  bpm: number;
  bars: number;
  drums: DrumHit[];
  melody: Note[];
  /** Null when there was no melody to read a key from. */
  key: Key | null;
}

export type StyleId = "lofi" | "trap" | "house" | "boombap";

export interface Chord {
  step: number;
  length: number;
  midis: number[];
  name: string;
  /** Root pitch class. */
  root: number;
}

export type Layer = "drums" | "bass" | "chords" | "melody";

/** A full arrangement, ready to play. */
export interface Song {
  style: StyleId;
  bpm: number;
  bars: number;
  key: Key;
  swing: number;
  drums: DrumHit[];
  bass: Note[];
  chords: Chord[];
  melody: Note[];
}
