/** Steps are 16th notes. A bar has 16 steps. Steps may be fractional (rolls). */
export const STEPS_PER_BAR = 16;

export type DrumKind = "kick" | "snare" | "hat" | "openhat";

export interface DrumHit {
  step: number;
  kind: DrumKind;
  /** 0..1 */
  velocity: number;
  /** True when the user played it, false or missing when Cadence added it. */
  yours?: boolean;
  /** Which heard hit this came from. */
  from?: number;
}

export interface Note {
  step: number;
  /** In steps. */
  length: number;
  midi: number;
  /** 0..1 */
  velocity: number;
  /** True when the user sang it, false or missing when Cadence added it. */
  yours?: boolean;
  /** Which heard note this came from. */
  from?: number;
}

export type Mode = "major" | "minor";

export interface Key {
  /** Pitch class of the tonic, 0 = C. */
  tonic: number;
  mode: Mode;
}

/** The recording as it was performed, before anything is moved onto the grid. */
export interface Heard {
  /** Length of the recording in seconds. */
  seconds: number;
  /** The moment that became step 0. */
  origin: number;
  /** Seconds per step at the tempo the user played. */
  stepSeconds: number;
  hits: { time: number; end: number; kind: DrumKind; velocity: number }[];
  notes: { start: number; end: number; midi: number }[];
  /** The pitch and loudness of the voice, 100 times a second. */
  line: { midi: number | null; level: number }[];
}

/** What the analyzer heard in a recording, snapped to a grid. */
export interface Analysis {
  bpm: number;
  bars: number;
  drums: DrumHit[];
  melody: Note[];
  /** Null when there was no melody to read a key from. */
  key: Key | null;
  heard?: Heard;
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
