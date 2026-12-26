import { median } from "./dsp";
import { FRAME_RATE, type PitchFrame } from "./pitch";

export interface HeardNote {
  /** Seconds from the start of the recording. */
  start: number;
  end: number;
  /** The note the singer meant, as whole semitones on their own tuning. */
  midi: number;
  level: number;
}

const SHORTEST = 0.09;

/**
 * How far the singer sits from standard tuning, in semitones (-0.5 to 0.5). People hum in tune
 * with themselves, not with a piano, so rounding their raw pitches picks wrong notes.
 */
export function tuningOf(frames: PitchFrame[]): number {
  let re = 0;
  let im = 0;
  for (let i = 3; i < frames.length - 3; i++) {
    const [a, b, c] = [frames[i - 3].midi, frames[i].midi, frames[i + 3].midi];
    if (a === null || b === null || c === null) continue;
    // Only frames where the pitch rests; slides pass through every tuning.
    if (Math.abs(b - a) > 0.2 || Math.abs(c - b) > 0.2) continue;
    const angle = 2 * Math.PI * b;
    re += Math.cos(angle) * frames[i].level;
    im += Math.sin(angle) * frames[i].level;
  }
  return re === 0 && im === 0 ? 0 : Math.atan2(im, re) / (2 * Math.PI);
}

/**
 * Splits a pitch line into notes: the cheapest way to explain the line as a series of held
 * semitones, where starting a new note has a price. Vibrato and slides cost less than the
 * extra notes they would otherwise become.
 */
export function findNotes(frames: PitchFrame[], tuning = tuningOf(frames)): HeardNote[] {
  const pitched = frames.filter((f) => f.midi !== null).map((f) => f.midi as number);
  if (pitched.length === 0) return [];
  const low = Math.floor(Math.min(...pitched)) - 1;
  const count = Math.ceil(Math.max(...pitched)) + 2 - low;

  const CHANGE = 7;
  const BEGIN = 4;
  const FINISH = 2;
  const WIDTH = 0.42;
  const REST = count; // The last state is "not singing".
  let costs = new Float64Array(count + 1).fill(Infinity);
  costs[REST] = 0;
  const back: Int16Array[] = [];
  for (const f of frames) {
    let cheapest = 0;
    for (let s = 1; s < count; s++) if (costs[s] < costs[cheapest]) cheapest = s;
    const next = new Float64Array(count + 1);
    const from = new Int16Array(count + 1);
    for (let s = 0; s < count; s++) {
      let best = costs[s];
      from[s] = s;
      if (costs[cheapest] + CHANGE < best) {
        best = costs[cheapest] + CHANGE;
        from[s] = cheapest;
      }
      if (costs[REST] + BEGIN < best) {
        best = costs[REST] + BEGIN;
        from[s] = REST;
      }
      const own = f.midi === null ? 0.9 : Math.min(4, 0.5 * ((f.midi - tuning - (low + s)) / WIDTH) ** 2);
      next[s] = best + own;
    }
    next[REST] = Math.min(costs[REST], costs[cheapest] + FINISH) + (f.midi === null ? 0 : 1.6);
    from[REST] = costs[REST] <= costs[cheapest] + FINISH ? REST : cheapest;
    back.push(from);
    costs = next;
  }

  let state = costs.indexOf(Math.min(...costs));
  const states = new Int16Array(frames.length);
  for (let f = frames.length - 1; f >= 0; f--) {
    states[f] = state;
    state = back[f][state];
  }

  const notes: HeardNote[] = [];
  for (let i = 0; i < frames.length; ) {
    let j = i;
    while (j < frames.length && states[j] === states[i]) j++;
    if (states[i] !== REST) for (const [a, b] of splitAtDips(frames, i, j)) notes.push(noteFrom(frames, a, b, low + states[i]));
    i = j;
  }
  return absorbScraps(notes).filter((n) => n.end - n.start >= SHORTEST);
}

function noteFrom(frames: PitchFrame[], from: number, to: number, midi: number): HeardNote {
  // A bridged gap at either edge is silence, not part of the note.
  while (from < to - 1 && frames[from].midi === null) from++;
  while (to > from + 1 && frames[to - 1].midi === null) to--;
  const levels = frames.slice(from, to).map((f) => f.level);
  return {
    start: frames[from].t - 0.5 / FRAME_RATE,
    end: frames[to - 1].t + 0.5 / FRAME_RATE,
    midi,
    level: median(levels.sort((a, b) => b - a).slice(0, Math.ceil(levels.length / 2))),
  };
}

/** "Da da da" on one pitch is three notes. The voice dips between them even when the pitch holds. */
function splitAtDips(frames: PitchFrame[], from: number, to: number): [number, number][] {
  const SIDE = Math.round(0.11 * FRAME_RATE);
  const cuts: number[] = [];
  for (let i = from + SIDE; i < to - SIDE; i++) {
    const here = frames[i].level;
    let left = 0;
    let right = 0;
    let lowest = true;
    for (let d = 1; d <= SIDE + 4; d++) {
      if (i - d >= from) left = Math.max(left, frames[i - d].level);
      if (i + d < to) right = Math.max(right, frames[i + d].level);
      if (d <= 6 && (frames[i - d].level < here || frames[i + d].level <= here)) lowest = false;
    }
    if (lowest && here < 0.56 * Math.min(left, right) && i - (cuts.at(-1) ?? from) >= SIDE) cuts.push(i);
  }
  const edges = [from, ...cuts, to];
  return edges.slice(1).map((end, i) => [edges[i], end]);
}

/** Folds the short sag or scoop at the edge of a long note back into it. */
function absorbScraps(notes: HeardNote[]): HeardNote[] {
  const SCRAP = 0.13;
  const length = (n: HeardNote) => n.end - n.start;
  const out: HeardNote[] = [];
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i];
    const next = notes[i + 1];
    const prev = out.at(-1);
    if (length(n) < SCRAP) {
      if (next && next.start - n.end < 0.04 && Math.abs(next.midi - n.midi) <= 2 && length(next) >= SCRAP) {
        next.start = n.start;
        continue;
      }
      if (prev && n.start - prev.end < 0.04 && Math.abs(prev.midi - n.midi) <= 2) {
        prev.end = n.end;
        continue;
      }
    }
    out.push(n);
  }
  return out;
}
