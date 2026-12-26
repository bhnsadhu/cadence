/** Steps are 16th notes. A bar has 16 steps. Steps may be fractional (rolls). */
export const STEPS_PER_BAR = 16;

export type KitKind = "kick" | "snare" | "hat" | "openhat";
/** A sound the user added on top of the kit. Each gets a row of its own. */
export type ExtraKind = `extra${number}`;
export type DrumKind = KitKind | ExtraKind;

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
  hits: { time: number; end: number; kind: KitKind; velocity: number }[];
  notes: { start: number; end: number; midi: number }[];
  /** Semitones the melody was moved by, always whole octaves, to sit where a lead belongs. */
  shift: number;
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
  /** Which step of the scale it stands on, 0 = home. */
  degree: number;
  /** 0..1 */
  velocity: number;
  /** True when the user picked it. */
  yours?: boolean;
}

/** One chord choice: when it starts, how long it lasts, and which step of the scale it stands on. */
export interface Choice {
  step: number;
  length: number;
  degree: number;
  yours?: boolean;
}

/** The rows of the score, which are also the channels of the mix. */
export type RowId = "melody" | "chords" | "hat" | "snare" | "kick" | "bass" | ExtraKind;

/** A full arrangement, ready to play. */
export interface Song {
  style: StyleId;
  bpm: number;
  bars: number;
  key: Key;
  /** How late every second 16th is played, as a part of a step. */
  swing: number;
  /** Steps in this song for each step the user played. 2 when the tempo was doubled. */
  scale: number;
  drums: DrumHit[];
  bass: Note[];
  /** The chord choices. `chords` is how the style plays them. */
  harmony: Choice[];
  chords: Chord[];
  melody: Note[];
}
