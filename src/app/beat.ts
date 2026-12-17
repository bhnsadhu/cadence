import { arrange } from "../engine/arrange";
import { STYLES } from "../engine/styles";
import type { Analysis, DrumHit, DrumKind, Layer, Song, StyleId } from "../engine/types";
import { STEPS_PER_BAR } from "../engine/types";

export const DRUM_KINDS: DrumKind[] = ["kick", "snare", "hat", "openhat"];
export const DRUM_LABEL: Record<DrumKind, string> = { kick: "Kick", snare: "Snare", hat: "Hat", openhat: "Open hat" };
export const DRUM_COLOR: Record<DrumKind, string> = {
  kick: "#FF7A45",
  snare: "#FF5CA8",
  hat: "#F5C451",
  openhat: "#4ADE80",
};
export const LAYER_COLOR: Record<Layer, string> = {
  melody: "#8B7CFF",
  chords: "#4C9AFF",
  bass: "#2DD4BF",
  drums: "#FF7A45",
};
const BEAT_COLORS = ["#8B7CFF", "#4C9AFF", "#2DD4BF", "#FF7A45", "#F5C451", "#FF5CA8", "#4ADE80"];

export type Mutes = Record<Layer, boolean>;

/** One idea: the take as heard, the recipe it is cooked in, and the user's changes. */
export interface Beat {
  id: string;
  name: string;
  color: string;
  createdAt: number;
  updatedAt: number;
  /** What the analyzer heard. Never changed after the take, so restyling keeps the idea. */
  analysis: Analysis;
  style: StyleId;
  /** Tempo the user set, per recipe. Missing means the recipe's fitted tempo. */
  bpm: Partial<Record<StyleId, number>>;
  /** The drum grid after the user's clicks, per recipe. Missing means as arranged. */
  drumEdits: Partial<Record<StyleId, DrumHit[]>>;
  mutes: Mutes;
  /** Pantry sound ids that play a drum lane instead of the recipe kit. */
  drumSounds: Partial<Record<DrumKind, string>>;
  /** Pantry sound id that plays the melody, or null for the recipe's lead. */
  melodySound: string | null;
  /** Drum lanes the user added by hand, shown even when empty. */
  extraLanes: DrumKind[];
  /** Overview of the recording for the "Your take" lane. Null for the example. */
  take: { seconds: number; peaks: number[] } | null;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** A friendly default name from the time of day, like "Late night idea". */
export function nameFor(date: Date, taken: string[]): string {
  const h = date.getHours();
  const base =
    h < 5 ? "Late night idea" : h < 12 ? "Morning idea" : h < 17 ? "Afternoon idea" : h < 22 ? "Evening idea" : "Late night idea";
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++) if (!taken.includes(`${base} ${n}`)) return `${base} ${n}`;
}

export function createBeat(
  analysis: Analysis,
  opts: { name: string; style: StyleId; index: number; take: Beat["take"]; now?: number },
): Beat {
  const now = opts.now ?? Date.now();
  return {
    id: newId(),
    name: opts.name,
    color: BEAT_COLORS[opts.index % BEAT_COLORS.length],
    createdAt: now,
    updatedAt: now,
    analysis,
    style: opts.style,
    bpm: {},
    drumEdits: {},
    mutes: { drums: false, bass: false, chords: false, melody: false },
    drumSounds: {},
    melodySound: null,
    extraLanes: [],
    take: opts.take,
  };
}

/** The arrangement for the beat's current recipe, with the user's grid edits applied. */
export function songOf(beat: Beat, style: StyleId = beat.style): Song {
  const song = arrange(beat.analysis, style);
  const edits = beat.drumEdits[style];
  return {
    ...song,
    bpm: beat.bpm[style] ?? song.bpm,
    drums: edits ?? song.drums,
  };
}

/** Turns one 16th of a drum lane on or off. */
export function toggleStep(beat: Beat, song: Song, kind: DrumKind, step: number): Beat {
  const on = song.drums.some((d) => d.kind === kind && Math.floor(d.step) === step);
  const drums = on
    ? song.drums.filter((d) => !(d.kind === kind && Math.floor(d.step) === step))
    : [...song.drums, { step, kind, velocity: step % 4 === 0 ? 0.95 : 0.8 }].sort((a, b) => a.step - b.step);
  return touch({ ...beat, drumEdits: { ...beat.drumEdits, [song.style]: drums } });
}

export function setStyle(beat: Beat, style: StyleId): Beat {
  return touch({ ...beat, style });
}

export function setBpm(beat: Beat, bpm: number): Beat {
  const clamped = Math.max(50, Math.min(180, Math.round(bpm)));
  return touch({ ...beat, bpm: { ...beat.bpm, [beat.style]: clamped } });
}

export function setMuted(beat: Beat, layer: Layer, muted: boolean): Beat {
  return touch({ ...beat, mutes: { ...beat.mutes, [layer]: muted } });
}

export function assignDrumSound(beat: Beat, kind: DrumKind, soundId: string | null): Beat {
  const drumSounds = { ...beat.drumSounds };
  if (soundId) drumSounds[kind] = soundId;
  else delete drumSounds[kind];
  const extraLanes = soundId && !beat.extraLanes.includes(kind) ? [...beat.extraLanes, kind] : beat.extraLanes;
  return touch({ ...beat, drumSounds, extraLanes });
}

export function assignMelodySound(beat: Beat, soundId: string | null): Beat {
  return touch({ ...beat, melodySound: soundId });
}

export function addLane(beat: Beat, kind: DrumKind): Beat {
  if (beat.extraLanes.includes(kind)) return beat;
  return touch({ ...beat, extraLanes: [...beat.extraLanes, kind] });
}

/** Drops every reference to a Pantry sound that was deleted. */
export function forgetSound(beat: Beat, soundId: string): Beat {
  const drumSounds = Object.fromEntries(Object.entries(beat.drumSounds).filter(([, id]) => id !== soundId));
  const melodySound = beat.melodySound === soundId ? null : beat.melodySound;
  if (Object.keys(drumSounds).length === Object.keys(beat.drumSounds).length && melodySound === beat.melodySound) return beat;
  return { ...beat, drumSounds, melodySound };
}

/** Drum lanes to show: anything with hits, a sound, or added by hand, in kit order. */
export function visibleLanes(beat: Beat, song: Song): DrumKind[] {
  return DRUM_KINDS.filter(
    (k) => song.drums.some((d) => d.kind === k) || beat.drumSounds[k] || beat.extraLanes.includes(k),
  );
}

export function rename(beat: Beat, name: string): Beat {
  const trimmed = name.trim();
  return trimmed && trimmed !== beat.name ? touch({ ...beat, name: trimmed.slice(0, 60) }) : beat;
}

function touch(beat: Beat): Beat {
  return { ...beat, updatedAt: Date.now() };
}

/** "bar.beat.sixteenth", 1-based, the way music software shows a position. */
export function positionLabel(step: number): string {
  if (step < 0) return "1.1.1";
  const s = Math.floor(step);
  return `${Math.floor(s / STEPS_PER_BAR) + 1}.${Math.floor((s % STEPS_PER_BAR) / 4) + 1}.${(s % 4) + 1}`;
}

/** The tempo each recipe would play this beat at, for the sidebar. */
export function recipeTempo(beat: Beat | null, style: StyleId): number {
  if (!beat) {
    const [lo, hi] = STYLES[style].bpmRange;
    return Math.round((lo + hi) / 2);
  }
  return beat.bpm[style] ?? arrange(beat.analysis, style).bpm;
}

/** Short "now", "5m", "2h", "3d" age for the sidebar. */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
}

/** Undo history: a stack of earlier versions of the beats list. */
export interface History<T> {
  past: T[];
  present: T;
}

export function record<T>(h: History<T>, next: T, limit = 60): History<T> {
  if (next === h.present) return h;
  return { past: [...h.past, h.present].slice(-limit), present: next };
}

export function undo<T>(h: History<T>): History<T> {
  if (h.past.length === 0) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1] };
}
