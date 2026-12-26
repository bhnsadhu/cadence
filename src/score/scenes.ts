import { lengthOf, mixOf, rowsOf, songOf, type Beat } from "../engine/beat";
import type { Heard, RowId, Song } from "../engine/types";
import { drawBeat, drawRaw, drawSnap, steady, type Look, type Pen, type RawView } from "./draw";
import { layoutScore, type Layout } from "./layout";
import { ADDED, YOURS } from "./palette";
import type { Box } from "./stage";

/** On a colour: white is the user's, black is Cadence's. */
export const ON_FIELD: Look = { yours: YOURS, added: ADDED, grid: ADDED, gridAlpha: 0.35 };
/** On the black stage there is only the user, and the empty steps they are about to land on. */
export const ON_STAGE: Look = { yours: YOURS, added: ADDED, grid: YOURS, gridAlpha: 0.35 };

/** Lays the score of a beat out in a box. Narrow screens get a wide score to scroll through. */
export function scoreIn(box: Box, beat: Beat, o: { labels: number; edge: number; leastStep?: number; maxDot?: number; onlyUsed?: boolean; fold?: number | "screen" }): Layout {
  const song = songOf(beat);
  const used = (row: RowId) => row === "melody" ? song.melody.length : row === "bass" ? song.bass.length : row === "chords" || song.drums.some((d) => d.kind === row || (row === "hat" && d.kind === "openhat"));
  const wide = o.leastStep ? lengthOf(song) * o.leastStep + o.labels + o.edge : 0;
  return layoutScore({
    width: Math.max(box.x + box.width, wide),
    height: box.height,
    top: box.y,
    bars: song.bars,
    rows: o.onlyUsed ? rowsOf(beat).filter(used) : rowsOf(beat),
    melody: song.melody,
    bass: song.bass,
    left: box.x + o.labels,
    right: o.edge,
    maxDot: o.maxDot,
    fold: o.fold,
  });
}

/** Lays out a recording: `seconds` of it from edge to edge, with the voice above and the taps below. */
export function rawIn(box: Box, start: number, seconds: number, midi: number): RawView {
  const size = Math.min(box.width, box.height * 2.4);
  return {
    left: box.x,
    start,
    second: box.width / Math.max(0.5, seconds),
    mid: box.y + box.height * 0.38,
    midi,
    semitone: (box.height * 0.5) / 16,
    dotY: box.y + box.height * 0.86,
    dot: Math.min(26, size * 0.024),
    line: Math.min(18, size * 0.0145),
  };
}

/** When the music in a recording starts, and how long it lasts. */
export function spanOf(heard: Pick<Heard, "hits" | "notes" | "seconds">): { start: number; seconds: number } {
  const from = Math.min(...heard.hits.map((h) => h.time), ...heard.notes.map((n) => n.start), heard.seconds);
  const to = Math.max(...heard.hits.map((h) => h.time + 0.12), ...heard.notes.map((n) => n.end), 0);
  const start = Math.max(0, from - 0.05);
  return { start, seconds: Math.max(0.8, to - start) };
}

export function middlePitch(line: Heard["line"]): number {
  const all = line.flatMap((f) => (f.midi === null ? [] : [f.midi])).sort((a, b) => a - b);
  return all[all.length >> 1] ?? 60;
}

const ease = (from: number, to: number, k: number) => from + (to - from) * k;

/**
 * The picture of a recording: drawn while it happens, then settled into place, then snapped to
 * the beat. The view glides whenever its target moves.
 */
export class RawScene {
  private view: RawView | null = null;
  private last = 0;
  private smoothed: { from: Heard["line"]; line: Heard["line"] } | null = null;

  /** A calm scene cuts from one picture to the next, and nothing flies. */
  constructor(private readonly calm = false) {}

  /** Draws the recording as it is `t` seconds in. */
  draw(g: Pen, target: RawView, heard: Pick<Heard, "hits" | "line"> | { hits: { time: number; velocity: number }[]; line: Heard["line"] }, t: number, now: number, color = YOURS) {
    const view = this.glide(target, now);
    drawRaw(g, view, heard as Pick<Heard, "hits" | "line">, t, color);
    return view;
  }

  snap(g: Pen, target: RawView, L: Layout, heard: Heard, song: Song, p: number, now: number, look = ON_STAGE) {
    if (this.calm) p = p < 0.5 ? 0 : 1;
    drawSnap(g, this.glide(target, now), L, { ...heard, line: this.steady(heard.line) }, song, p, look);
  }

  steady(line: Heard["line"]): Heard["line"] {
    if (this.smoothed?.from !== line) this.smoothed = { from: line, line: steady(line) };
    return this.smoothed.line;
  }

  private glide(target: RawView, now: number): RawView {
    const k = this.view && !this.calm ? 1 - Math.exp(-(now - this.last) / 0.13) : 1;
    this.last = now;
    const from = this.view ?? target;
    this.view = {
      ...target,
      start: ease(from.start, target.start, k),
      second: ease(from.second, target.second, k),
      midi: ease(from.midi, target.midi, k),
      semitone: ease(from.semitone, target.semitone, k),
    };
    return this.view;
  }
}

/** Rows that play only the user's sounds, and rows that are switched off. */
export function rowStates(beat: Beat, hasOwn: boolean): { mine: Set<RowId>; quiet: Set<RowId> } {
  const mine = new Set<RowId>();
  const quiet = new Set<RowId>();
  for (const row of rowsOf(beat)) {
    const mix = mixOf(beat, row);
    if (!mix.on) quiet.add(row);
    if (hasOwn && (beat.justMine || mix.source === "mine")) mine.add(row);
  }
  return { mine, quiet };
}

export function drawScore(g: Pen, L: Layout, beat: Beat, o: { now: number | null; revealed?: number; hasOwn: boolean; look?: Look }) {
  const song = songOf(beat);
  drawBeat(g, L, song, { now: o.now, stepSeconds: 60 / song.bpm / 4, revealed: o.revealed, look: o.look ?? ON_FIELD, ...rowStates(beat, o.hasOwn) });
}
