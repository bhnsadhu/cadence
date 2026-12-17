import type { Analysis } from "./types";

/** A hummed hook with table taps, for trying the app without a microphone. */
export const EXAMPLE: Analysis = {
  bpm: 86,
  bars: 2,
  key: { tonic: 9, mode: "minor" },
  drums: [
    { step: 0, kind: "kick", velocity: 1 },
    { step: 4, kind: "snare", velocity: 0.9 },
    { step: 7, kind: "kick", velocity: 0.7 },
    { step: 10, kind: "kick", velocity: 0.85 },
    { step: 12, kind: "snare", velocity: 0.9 },
    { step: 16, kind: "kick", velocity: 1 },
    { step: 20, kind: "snare", velocity: 0.9 },
    { step: 26, kind: "kick", velocity: 0.85 },
    { step: 28, kind: "snare", velocity: 0.9 },
  ],
  melody: [
    { step: 0, length: 3, midi: 69, velocity: 0.9 },
    { step: 3, length: 3, midi: 72, velocity: 0.8 },
    { step: 6, length: 2, midi: 76, velocity: 0.85 },
    { step: 8, length: 4, midi: 74, velocity: 0.9 },
    { step: 12, length: 4, midi: 72, velocity: 0.75 },
    { step: 16, length: 3, midi: 71, velocity: 0.85 },
    { step: 19, length: 3, midi: 69, velocity: 0.8 },
    { step: 22, length: 2, midi: 67, velocity: 0.75 },
    { step: 24, length: 8, midi: 69, velocity: 0.9 },
  ],
};
