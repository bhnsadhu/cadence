import type { Key, StyleId } from "./types";

/** One hit of a pattern: the step, and how hard. */
type Hit = [step: number, velocity: number];
/** A stretch of a pattern: the step, how long, and how hard. */
type Held = [step: number, length: number, velocity: number];

export interface StyleDef {
  id: StyleId;
  name: string;
  /** Tempo the style feels right at. The user's tempo is doubled or halved toward it. */
  bpmRange: [number, number];
  /** How late every second 16th is played, as a part of a step. A third is a full shuffle. */
  swing: number;
  /** Key used when the recording had no melody. */
  defaultKey: Key;
  /** Scale degrees (0-based) the style plays by itself, per mode. */
  progression: { major: number[]; minor: number[] };
  /** Notes per chord: 3 triad, 4 seventh, 5 ninth. */
  chordSize: 3 | 4 | 5;
  /** Two chords a bar when the loop is short, so there is somewhere to go. */
  quickChords: boolean;
  /** Middle of the keys, and the lowest bass note, as midi. */
  keysAt: number;
  bassFrom: number;
  /** How the keys play a chord that lasts a whole bar, and one that lasts half. */
  keys: { bar: Held[]; half: Held[] };
  /** Two bars of drums. They repeat over the loop. */
  drums: { kick: Hit[]; snare: Hit[]; hat: Hit[]; openhat: Hit[] };
  /** What the style can't do without, even when the user played their own. */
  always: { kick: Hit[]; snare: Hit[] };
}

const every = (from: number, to: number, by: number, velocity: (step: number) => number): Hit[] => {
  const out: Hit[] = [];
  for (let s = from; s < to; s += by) out.push([s, velocity(s)]);
  return out;
};

export const STYLES: Record<StyleId, StyleDef> = {
  lofi: {
    id: "lofi",
    name: "Lofi",
    bpmRange: [70, 92],
    swing: 0.2,
    defaultKey: { tonic: 9, mode: "minor" },
    progression: { major: [1, 4, 0, 5], minor: [3, 6, 2, 5] },
    chordSize: 5,
    quickChords: true,
    keysAt: 62,
    bassFrom: 33,
    keys: { bar: [[0, 10, 0.8], [10, 6, 0.55]], half: [[0, 8, 0.75]] },
    drums: {
      kick: [[0, 0.95], [7, 0.55], [10, 0.8], [16, 0.95], [19, 0.5], [26, 0.8]],
      snare: [[4, 0.85], [12, 0.85], [20, 0.85], [28, 0.85], [31, 0.25]],
      hat: [...every(0, 32, 2, (s) => (s % 4 === 0 ? 0.6 : 0.4)), [11, 0.2], [27, 0.22]],
      openhat: [],
    },
    always: { kick: [], snare: [] },
  },
  trap: {
    id: "trap",
    name: "Trap",
    bpmRange: [65, 80],
    swing: 0,
    defaultKey: { tonic: 4, mode: "minor" },
    progression: { major: [5, 3, 0, 4], minor: [0, 5, 3, 4] },
    chordSize: 3,
    quickChords: false,
    keysAt: 60,
    bassFrom: 29,
    keys: { bar: [[0, 16, 0.8]], half: [[0, 8, 0.8]] },
    drums: {
      kick: [[0, 1], [6, 0.8], [10, 0.9], [16, 1], [19, 0.8], [26, 0.9], [30, 0.7]],
      snare: [[4, 0.95], [12, 0.95], [20, 0.95], [28, 0.95]],
      hat: [
        ...every(0, 14, 1, (s) => (s % 4 === 0 ? 0.75 : s % 2 === 0 ? 0.55 : 0.38)),
        ...every(14, 16, 0.5, (s) => 0.35 + (s - 14) * 0.2),
        ...every(16, 24, 1, (s) => (s % 4 === 0 ? 0.75 : s % 2 === 0 ? 0.55 : 0.38)),
        ...every(24, 26, 0.5, (s) => 0.7 - (s - 24) * 0.15),
        ...every(26, 29, 1, (s) => (s % 4 === 0 ? 0.75 : 0.5)),
        ...every(29, 32, 0.5, (s) => 0.3 + (s - 29) * 0.14),
      ],
      openhat: [],
    },
    always: { kick: [], snare: [] },
  },
  house: {
    id: "house",
    name: "House",
    bpmRange: [118, 128],
    swing: 0.08,
    defaultKey: { tonic: 2, mode: "minor" },
    progression: { major: [0, 4, 5, 3], minor: [0, 6, 5, 6] },
    chordSize: 5,
    quickChords: false,
    keysAt: 63,
    bassFrom: 34,
    keys: { bar: [[0, 1.5, 0.8], [3, 1.5, 0.7], [6, 1.5, 0.75], [10, 1.5, 0.8], [13, 1.5, 0.65]], half: [[0, 1.5, 0.8], [3, 1.5, 0.7], [6, 1.5, 0.75]] },
    drums: {
      kick: every(0, 32, 4, () => 1),
      snare: [[4, 0.9], [12, 0.9], [20, 0.9], [28, 0.9]],
      hat: every(0, 32, 1, (s) => (s % 4 === 2 ? 0 : s % 2 === 0 ? 0.45 : 0.28)).filter(([, v]) => v > 0),
      openhat: every(2, 32, 4, () => 0.7),
    },
    always: { kick: every(0, 32, 4, () => 1), snare: [[4, 0.8], [12, 0.8], [20, 0.8], [28, 0.8]] },
  },
  boombap: {
    id: "boombap",
    name: "Boom bap",
    bpmRange: [84, 98],
    swing: 0.26,
    defaultKey: { tonic: 0, mode: "minor" },
    progression: { major: [0, 5, 1, 4], minor: [0, 3, 0, 4] },
    chordSize: 4,
    quickChords: true,
    keysAt: 61,
    bassFrom: 33,
    keys: { bar: [[0, 6, 0.85], [10, 4, 0.65]], half: [[0, 6, 0.8]] },
    drums: {
      kick: [[0, 1], [7, 0.55], [10, 0.9], [16, 1], [18, 0.6], [25, 0.55], [26, 0.9]],
      snare: [[4, 1], [12, 1], [20, 1], [28, 1], [23, 0.22], [31, 0.28]],
      hat: [...every(0, 30, 2, (s) => (s % 4 === 0 ? 0.75 : 0.5)), [15, 0.25]],
      openhat: [[30, 0.5]],
    },
    always: { kick: [], snare: [] },
  },
};

export const STYLE_ORDER: StyleId[] = ["lofi", "trap", "house", "boombap"];
