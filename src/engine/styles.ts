import type { Key, StyleId } from "./types";

export interface StyleDef {
  id: StyleId;
  name: string;
  /** Tempo the style feels right at. The user's tempo is doubled or halved toward it. */
  bpmRange: [number, number];
  /** Tone.js swing amount on 16ths, 0..1. */
  swing: number;
  /** Key used when the recording had no melody. */
  defaultKey: Key;
  /** Scale degrees (0-based) for bars with no melody to fit, per mode. */
  progression: { major: number[]; minor: number[] };
  /** Notes per chord: 3 triad, 4 seventh, 5 ninth. */
  chordSize: number;
  template: {
    kick: number[];
    snare: number[];
    hat: number[];
    openhat: number[];
  };
}

export const STYLES: Record<StyleId, StyleDef> = {
  lofi: {
    id: "lofi",
    name: "Lofi",
    bpmRange: [70, 92],
    swing: 0.35,
    defaultKey: { tonic: 9, mode: "minor" },
    progression: { major: [1, 4, 0, 5], minor: [3, 6, 2, 5] },
    chordSize: 5,
    template: {
      kick: [0, 7, 10],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      openhat: [],
    },
  },
  trap: {
    id: "trap",
    name: "Trap",
    bpmRange: [65, 80],
    swing: 0,
    defaultKey: { tonic: 4, mode: "minor" },
    progression: { major: [5, 3, 0, 4], minor: [0, 5, 3, 4] },
    chordSize: 3,
    template: {
      kick: [0, 3, 10],
      snare: [4, 12],
      hat: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      openhat: [],
    },
  },
  house: {
    id: "house",
    name: "House",
    bpmRange: [118, 128],
    swing: 0.1,
    defaultKey: { tonic: 2, mode: "minor" },
    progression: { major: [0, 4, 5, 3], minor: [0, 6, 5, 6] },
    chordSize: 4,
    template: {
      kick: [0, 4, 8, 12],
      snare: [4, 12],
      hat: [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15],
      openhat: [2, 6, 10, 14],
    },
  },
  boombap: {
    id: "boombap",
    name: "Boom bap",
    bpmRange: [84, 98],
    swing: 0.45,
    defaultKey: { tonic: 0, mode: "minor" },
    progression: { major: [0, 5, 1, 4], minor: [0, 3, 0, 4] },
    chordSize: 4,
    template: {
      kick: [0, 9, 10],
      snare: [4, 12],
      hat: [0, 2, 4, 6, 8, 10, 12, 14],
      openhat: [],
    },
  },
};

export const STYLE_ORDER: StyleId[] = ["lofi", "trap", "house", "boombap"];
