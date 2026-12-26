import { STEPS_PER_BAR, type Note, type RowId } from "../engine/types";

export interface Row {
  id: RowId;
  top: number;
  height: number;
  mid: number;
}

export interface Layout {
  width: number;
  height: number;
  left: number;
  bars: number;
  /** Pixels per 16th note. */
  step: number;
  /** Extra room between bars. */
  gutter: number;
  /** Even more room after every second bar, when the score is shown two bars at a time. */
  fold?: number;
  rows: Row[];
  /** Radius of a full-strength kick. Everything else is sized from it. */
  dot: number;
  /** Pitch in the middle of the melody row, and pixels per semitone. */
  melody: { mid: number; semitone: number };
  bass: { mid: number; semitone: number };
}

const WEIGHT: Record<string, number> = { melody: 5, chords: 3.4, hat: 1.5, snare: 1.9, kick: 2.2, bass: 2.6 };

export interface LayoutOptions {
  width: number;
  height: number;
  bars: number;
  rows: RowId[];
  melody: Pick<Note, "midi">[];
  bass: Pick<Note, "midi">[];
  left?: number;
  right?: number;
  /** Where the first row starts. */
  top?: number;
  /** Largest dot allowed, for small screens and the clip. */
  maxDot?: number;
  /** Makes two bars fill the width and puts the rest behind them, this much further apart. */
  fold?: number;
}

export function layoutScore(o: LayoutOptions): Layout {
  const left = o.left ?? 0;
  const inner = o.width - left - (o.right ?? 0);
  const across = o.fold ? 2 : o.bars;
  const steps = across * STEPS_PER_BAR;
  const gutter = Math.min(20, (inner / steps) * 0.55);
  const step = (inner - gutter * (across - 1)) / steps;

  const total = o.rows.reduce((s, r) => s + (WEIGHT[r] ?? 1.8), 0);
  let top = o.top ?? 0;
  const rows = o.rows.map((id) => {
    const height = ((WEIGHT[id] ?? 1.8) / total) * o.height;
    const row = { id, top, height, mid: top + height / 2 };
    top += height;
    return row;
  });
  const heightOf = (id: RowId) => rows.find((r) => r.id === id)?.height ?? 0;

  const dot = Math.min(step * 0.56, (heightOf("kick") || o.height * 0.14) * 0.4, o.maxDot ?? 30);
  return {
    width: o.width,
    height: o.height,
    left,
    bars: o.bars,
    step,
    gutter,
    fold: o.fold,
    rows,
    dot,
    melody: pitchScale(o.melody, heightOf("melody") - dot * 2.4, 12),
    bass: pitchScale(o.bass, heightOf("bass") - dot * 2.6, 9),
  };
}

/** Centres the notes in their row. A narrow tune is not blown up past what a wide one would get. */
function pitchScale(notes: Pick<Note, "midi">[], room: number, atLeast: number) {
  if (notes.length === 0) return { mid: 66, semitone: room / atLeast };
  const lo = Math.min(...notes.map((n) => n.midi));
  const hi = Math.max(...notes.map((n) => n.midi));
  return { mid: (lo + hi) / 2, semitone: Math.max(1, room) / Math.max(atLeast, hi - lo) };
}

export function rowOf(L: Layout, id: RowId): Row | undefined {
  return L.rows.find((r) => r.id === id);
}

/** Where a moment sits: dots and the round starts of lines are centred on it. */
export function stepX(L: Layout, step: number): number {
  const bar = Math.min(L.bars - 1, Math.max(0, Math.floor(step / STEPS_PER_BAR + 1e-6)));
  return L.left + (step + 0.5) * L.step + bar * L.gutter + (L.fold ?? 0) * Math.floor(bar / 2);
}

/** Where the line of a note that lasts until `step` stops, a little short of the next one. */
export function endX(L: Layout, step: number): number {
  return stepX(L, step - 1) + L.step * 0.35;
}

/** The 16th under a point, or null outside the score. */
export function stepAtX(L: Layout, x: number): number | null {
  const barWidth = STEPS_PER_BAR * L.step + L.gutter;
  const bar = Math.floor((x - L.left) / barWidth);
  if (bar < 0 || bar >= L.bars) return null;
  const inBar = Math.floor((x - L.left - bar * barWidth) / L.step);
  return bar * STEPS_PER_BAR + Math.min(STEPS_PER_BAR - 1, inBar);
}

export function rowAtY(L: Layout, y: number): Row | null {
  return L.rows.find((r) => y >= r.top && y < r.top + r.height) ?? null;
}

export function pitchY(row: Row, scale: { mid: number; semitone: number }, midi: number): number {
  return row.mid - (midi - scale.mid) * scale.semitone;
}

export function midiAtY(row: Row, scale: { mid: number; semitone: number }, y: number): number {
  return scale.mid - (y - row.mid) / scale.semitone;
}
