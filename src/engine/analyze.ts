import { median, percentile, rms } from "./dsp";
import { findGrid, type Grid } from "./grid";
import { findHits, joinTails, maybeTails, MIN_SINGING, nameHits, type HeardHit } from "./hits";
import { findNotes, type HeardNote } from "./notes";
import { trackPitch } from "./pitch";
import { detectKey, snapToKey } from "./theory";
import type { Analysis, DrumHit, KitKind, Note } from "./types";
import { STEPS_PER_BAR } from "./types";

/** How tightly people play, in seconds. A tap is precise, the start of a hum is not. */
const TAP_SLACK = 0.022;
const HUM_SLACK = 0.045;

export interface AnalyzeOptions {
  /** Used when the recording has too few events to read a tempo from. */
  fallbackBpm?: number;
}

/** Turns a mono recording into a tempo, drum hits and a melody on a 16th-note grid. */
export function analyze(input: Float32Array, sampleRate: number, opts: AnalyzeOptions = {}): Analysis {
  const fallbackBpm = opts.fallbackBpm ?? 90;
  const empty: Analysis = { bpm: fallbackBpm, bars: 2, drums: [], melody: [], key: null };
  if (peakOf(input) < 0.01) return empty;
  const x = normalize(input);

  const line = trackPitch(x, sampleRate, noiseGate(x));
  let sung = findNotes(line);
  const found = findHits(x, sampleRate, sung);
  sung = sung.filter((n) => !isDrumTone(n, found));
  if (found.length > 0 && sung.reduce((s, n) => s + n.end - n.start, 0) < MIN_SINGING) sung = [];
  if (found.length + sung.length === 0) return empty;

  const loudest = Math.max(1e-12, ...found.map((h) => h.energy));
  const maybe = maybeTails(found);
  const grid = findGrid(
    [
      ...found.map((h, i) => ({
        time: h.time,
        slack: TAP_SLACK,
        accent: Math.sqrt(h.energy / loudest),
        maybeTail: maybe[i],
      })),
      ...sung.map((n) => ({ time: n.start, slack: HUM_SLACK, accent: 0.5 })),
    ],
    fallbackBpm,
  );
  const hits = joinTails(found, grid.tails);
  const stepSeconds = 60 / grid.bpm / 4;
  const kinds = placeBarLine(grid, hits);
  const hitSteps = hits.map((h) => stepAt(h.time, grid, TAP_SLACK));
  const velocities = hits.map((h) => clamp(0.35 + 0.65 * Math.sqrt(h.energy / loudest), 0, 1));
  const drums: DrumHit[] = hits.map((_, i) => ({
    step: hitSteps[i],
    kind: kinds[i],
    velocity: velocities[i],
    yours: true,
    from: i,
  }));

  const key = detectKey(sung.map((n) => ({ midi: n.midi, length: n.end - n.start })));
  const loudestNote = Math.max(1e-9, ...sung.map((n) => n.level));
  const melody: Note[] = key
    ? sung.map((n, i) => ({
        step: stepAt(n.start, grid, HUM_SLACK),
        length: Math.max(1, Math.round((n.end - n.start) / stepSeconds)),
        midi: snapToKey(n.midi, key),
        velocity: clamp(0.5 + 0.5 * (n.level / loudestNote), 0, 1),
        yours: true,
        from: i,
      }))
    : [];

  const shift = toSingingRange(melody);
  const moved = melody.map((n) => ({ ...n, midi: n.midi + shift }));
  const loop = makeLoop(dedupeDrums(drums), dedupeNotes(moved));
  return {
    bpm: Math.round(grid.bpm),
    ...loop,
    key,
    heard: {
      seconds: input.length / sampleRate,
      origin: grid.origin,
      stepSeconds,
      shift,
      hits: hits.map((h, i) => ({ time: h.time, end: h.end, kind: kinds[i], velocity: velocities[i] })),
      notes: sung.map((n) => ({ start: n.start, end: n.end, midi: n.midi })),
      line: line.map((f) => ({ midi: f.midi, level: f.level })),
    },
  };
}

/**
 * People nearly always start on the one, but not always. Moves the bar line to another beat when
 * the kicks and snares clearly say so, and returns the drum names that go with it.
 */
function placeBarLine(grid: Grid, hits: HeardHit[]): KitKind[] {
  const beat = 60 / grid.bpm;
  const steps = hits.map((h) => stepAt(h.time, grid, TAP_SLACK));
  let best = { score: -Infinity, beats: 0, kinds: [] as KitKind[] };
  for (const beats of [0, 1, 2, -1]) {
    const named = nameHits(hits, steps.map((s) => s + beats * 4));
    const score = named.score + (beats === 0 ? 0 : -7);
    if (score > best.score) best = { score, beats, kinds: named.kinds };
  }
  grid.origin -= best.beats * beat;
  return best.kinds;
}

/** The step a performed moment was meant for. Off-beat 16ths need a bit more evidence. */
function stepAt(time: number, grid: Grid, slack: number): number {
  const sixteenth = 60 / grid.bpm / 4;
  const at = (time - grid.origin) / sixteenth;
  let best = Math.round(at);
  let bestCost = Infinity;
  for (const s of [Math.floor(at), Math.ceil(at)]) {
    const cost = 0.5 * (((at - s) * sixteenth) / slack) ** 2 + (s % 2 !== 0 ? 1.2 : 0);
    if (cost < bestCost) {
      bestCost = cost;
      best = s;
    }
  }
  return best;
}

/** A beatboxed "b" or a knock on hollow wood has a short pitch of its own. It is not singing. */
function isDrumTone(n: HeardNote, hits: HeardHit[]): boolean {
  return n.end - n.start < 0.2 && hits.some((h) => h.time > n.start - 0.05 && h.time < n.start + 0.06);
}

/**
 * Cuts the performance to a loop of 2 or 4 bars.
 * - One bar plays twice.
 * - Three bars get the second one again as the fourth, so the loop doesn't end in a hole.
 * - Notes just before the first beat are a pickup: they lead in from the end of the loop.
 * - The last note often lands on the beat after the loop. The loop's own start covers it.
 * - A take that starts mid-bar wraps its tail round into the empty start.
 */
function makeLoop(drums: DrumHit[], melody: Note[]): Pick<Analysis, "bars" | "drums" | "melody"> {
  const OVERHANG = 3;
  const all = [...drums, ...melody].map((e) => e.step);
  const first = Math.max(0, Math.min(...all));
  const last = Math.max(0, ...all);
  const played = clamp(Math.ceil((last + 1 - OVERHANG) / STEPS_PER_BAR), 1, 4);
  const bars = played <= 2 ? 2 : 4;
  const total = bars * STEPS_PER_BAR;
  const copy = played === 1 ? { from: 0, to: 1 } : played === 3 ? { from: 1, to: 3 } : null;

  const place = <T extends { step: number }>(events: T[]): T[] => {
    const inside = events.filter((e) => e.step >= 0 && e.step < played * STEPS_PER_BAR);
    const out = [...inside];
    if (copy) {
      const shift = (copy.to - copy.from) * STEPS_PER_BAR;
      for (const e of inside) if (Math.floor(e.step / STEPS_PER_BAR) === copy.from) out.push({ ...e, step: e.step + shift });
    }
    const end = played * STEPS_PER_BAR;
    const pickups = events.filter((e) => e.step < 0 && e.step >= -4).map((e) => ({ ...e, step: e.step + total }));
    const tail = events.filter((e) => e.step >= end && e.step < end + first).map((e) => ({ ...e, step: e.step - end }));
    const free = (p: T) => !out.some((e) => Math.abs(e.step - p.step) < 1);
    return [...out, ...[...pickups, ...tail].filter(free)].sort((a, b) => a.step - b.step);
  };
  return { bars, drums: place(drums), melody: trimNotes(place(melody), total) };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function peakOf(x: Float32Array): number {
  let p = 0;
  for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i]));
  return p;
}

function normalize(input: Float32Array): Float32Array {
  let mean = 0;
  for (let i = 0; i < input.length; i++) mean += input[i];
  mean /= Math.max(1, input.length);
  let peak = 0;
  for (let i = 0; i < input.length; i++) peak = Math.max(peak, Math.abs(input[i] - mean));
  const out = new Float32Array(input.length);
  const g = peak > 0 ? 0.9 / peak : 1;
  for (let i = 0; i < input.length; i++) out[i] = (input[i] - mean) * g;
  return out;
}

/** Level below which a frame is room noise. Someone who never pauses leaves no noise to measure. */
function noiseGate(x: Float32Array): number {
  const levels: number[] = [];
  for (let i = 0; i + 1024 <= x.length; i += 512) levels.push(rms(x, i, 1024));
  const quiet = percentile(levels, 10);
  const loud = percentile(levels, 95);
  return Math.max(Math.min(quiet * 2.5, loud * 0.2), loud * 0.05, 0.004);
}

function dedupeDrums(hits: DrumHit[]): DrumHit[] {
  const map = new Map<string, DrumHit>();
  for (const h of hits) {
    const k = `${h.step}:${h.kind}`;
    const prev = map.get(k);
    if (!prev || prev.velocity < h.velocity) map.set(k, h);
  }
  return [...map.values()].sort((a, b) => a.step - b.step);
}

function dedupeNotes(notes: Note[]): Note[] {
  const sorted = [...notes].sort((a, b) => a.step - b.step || b.length - a.length);
  const out: Note[] = [];
  for (const n of sorted) if (out.at(-1)?.step !== n.step) out.push({ ...n });
  return out;
}

/** Ends every note where the next one starts, or at the end of the loop. */
function trimNotes(notes: Note[], total: number): Note[] {
  return notes.map((n, i) => ({ ...n, length: Math.max(1, Math.min(n.length, (notes[i + 1]?.step ?? total) - n.step)) }));
}

/** How far to move the whole melody, in octaves, so it sits around middle C. */
function toSingingRange(notes: Note[]): number {
  if (notes.length === 0) return 0;
  const mid = median(notes.map((n) => n.midi));
  let shift = 0;
  while (mid + shift < 60) shift += 12;
  while (mid + shift > 76) shift -= 12;
  return shift;
}
