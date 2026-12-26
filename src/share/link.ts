import { playChords } from "../engine/arrange";
import { isExtra, newBeat, setChord, songOf, type Beat, type RowMix, type SoundId, type Source } from "../engine/beat";
import { STYLES, STYLE_ORDER } from "../engine/styles";
import type { Analysis, Choice, DrumHit, ExtraKind, Heard, Key, KitKind, Note, RowId, Song, StyleId } from "../engine/types";
import { STEPS_PER_BAR } from "../engine/types";
import { BANDS, lineOf, MOMENTS_COUNT, sketchNotes, type NoteSketch, type Sketches, type TapSketch, type Tone, type VoiceSketch } from "../sound/sketch";
import { fromLetters, Pack, toLetters } from "./pack";
import { soundAt, type Recordings } from "./story";

/**
 * A whole beat inside a link: the song as it sounds right now, how it was performed, and a sketch
 * of every sound it was made with. No server is involved. What the link says is all there is.
 */
export interface Parcel {
  beat: Beat;
  /** The recording behind the beat, as far as it can be told from the sketches. */
  heard: Heard;
  sketches: Sketches;
}

/** Changes when links are written differently. Old ones have to stay readable. */
const VERSION = "1";

export function writeLink(beat: Beat, rec: Recordings, sketches: Pick<Sketches, "taps" | "voice">): string {
  const pack = new Pack();
  carry(pack, prepare(beat, rec, sketches));
  return VERSION + toLetters(pack.finish());
}

/** Null when the link is damaged, or comes from a newer version than this one. */
export function readLink(code: string): Parcel | null {
  const bytes = code[0] === VERSION ? fromLetters(code.slice(1)) : null;
  if (!bytes) return null;
  try {
    return unwrap(carry(new Pack(bytes)));
  } catch {
    return null;
  }
}

/** One hit of the performance. */
interface Strike {
  /** In hundredths of a second. */
  time: number;
  sound: SoundId;
  /** 0 to 7 */
  loud: number;
}

interface Sent {
  style: StyleId;
  justMine: boolean;
  bpm: number;
  bars: number;
  key: Key;
  scale: number;
  extras: ExtraKind[];
  harmony: Choice[];
  drums: DrumHit[];
  melody: Note[];
  bass: Note[];
  names: Beat["names"];
  mix: Beat["mix"];
  strikes: Strike[];
  notes: NoteSketch[];
  /** In octaves. */
  shift: number;
  taps: Partial<Record<SoundId, TapSketch>>;
  voice: VoiceSketch | null;
}

const KIT = ["kick", "snare", "hat"] as const;
const DRUMS = ["kick", "snare", "hat", "openhat"] as const;
const SCALES = [0.5, 1, 2];
const SOURCES: Source[] = ["mine", "kit", "both"];
/** How finely steps are counted: whole 16ths if that is enough. */
const UNITS = [1, 2, 4, 12];
/** Words that are sent as a number. New ones go at the end. */
const WORDS = ["", ..."knock snap hum clap tap mug pen keys desk spoon door beatbox whistle voice thump bump pat flick slap click tick clink cup table glass bottle book".split(" ")];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// ---- the format ----

function list<T>(p: Pack, name: string, most: number, from: readonly T[] | undefined, one: (x: T | undefined, before: T | undefined) => T): T[] {
  const n = p.count(`${name} how many`, from && Math.min(most, from.length));
  if (n > most) throw new Error(`Too many: ${name}`);
  const out: T[] = [];
  for (let i = 0; i < n; i++) out.push(one(from?.[i], out[i - 1]));
  return out;
}

/** Writes `s`, or reads what somebody else wrote. The order of the lines is the format. */
function carry(p: Pack, s?: Sent): Sent {
  const style = STYLE_ORDER[p.even(2, s && STYLE_ORDER.indexOf(s.style))];
  const justMine = p.flag("just mine", s?.justMine);
  const bpm = clamp(p.even(8, s?.bpm), 50, 200);
  const bars = p.even(3, s && s.bars - 1) + 1;
  const key: Key = { tonic: p.even(4, s?.key.tonic) % 12, mode: p.flag("minor", s && s.key.mode === "minor") ? "minor" : "major" };
  const scale = SCALES[p.even(2, s && SCALES.indexOf(s.scale))] ?? 1;
  const extras = list(p, "extras", 12, s?.extras, (x): ExtraKind => `extra${p.count("extra", x && Number(x.slice(5)))}`);
  const total = bars * STEPS_PER_BAR;

  const slots = clamp(p.count("chords", s?.harmony.length), 1, 32);
  const harmony = Array.from({ length: slots }, (_, i): Choice => {
    const degree = p.pick("degree", 3, s?.harmony[i].degree) % 7;
    const yours = p.flag("picked", s && s.harmony[i].yours === true);
    return { step: (i * total) / slots, length: total / slots, degree, ...(yours ? { yours } : null) };
  });

  const sounds: SoundId[] = [...KIT, ...extras];
  const strikes = list(p, "strikes", 200, s?.strikes, (x, before): Strike => ({
    time: Math.min(2000, (before?.time ?? 0) + p.count("strike time", x && x.time - (before?.time ?? 0))),
    sound: sounds[p.count("strike sound", x && sounds.indexOf(x.sound))] ?? "kick",
    loud: p.pick("strike loud", 3, x?.loud),
  }));

  const drums = [...DRUMS, ...extras].flatMap((kind) => {
    const own = s?.drums.filter((d) => d.kind === kind);
    const unit = carryUnit(p, own?.map((d) => d.step));
    const heardAs = kind === "openhat" ? "hat" : kind;
    let from = -1;
    let last = -1;
    return list(p, kind, 400, own, (d): DrumHit => {
      last += 1 + p.count(`${kind} step`, d && Math.max(0, Math.round(d.step * unit) - last - 1));
      const velocity = p.pick(`${kind} loud`, 4, d && Math.round(clamp(d.velocity, 0, 1) * 15)) / 15;
      const hit: DrumHit = { step: Math.min(total - 1 / unit, last / unit), kind, velocity };
      if (!p.flag(`${kind} yours`, d && d.yours === true)) return hit;
      hit.yours = true;
      const next = strikes.findIndex((x, i) => i > from && x.sound === heardAs);
      if (p.flag("heard", d && d.from !== undefined)) from = hit.from = p.flag(`${kind} next`, d && d.from === next) ? next : p.count("which", d?.from);
      return hit;
    });
  });

  const melody = carryNotes(p, "tune", total, 64, s?.melody);
  const bass = carryNotes(p, "bass", total, 38, s?.bass);

  const names: Beat["names"] = {};
  for (const id of [...sounds, "voice" as const]) if (p.flag("named", s && s.names[id] !== undefined)) names[id] = carryWord(p, s?.names[id]);

  const mix: Beat["mix"] = {};
  for (const row of ["melody", "chords", "hat", "snare", "kick", "bass", ...extras] as RowId[]) {
    const m = s?.mix[row];
    if (!p.flag("mixed", s && m !== undefined)) continue;
    mix[row] = {
      source: SOURCES[p.pick("source", 2, m && SOURCES.indexOf(m.source))] ?? "both",
      level: clamp(p.signed("level", m && Math.round(m.level)), -18, 8),
      on: p.flag("on", m?.on),
    } satisfies RowMix;
  }

  const notes = list(p, "notes", 200, s?.notes, (n, before): NoteSketch => {
    const end = before ? before.start + before.length : 0;
    return {
      start: clamp(end + p.signed("note time", n && n.start - end), 0, 2000),
      length: Math.max(1, p.count("note length", n?.length)),
      pitch: clamp((before?.pitch ?? 220) + p.signed("note pitch", n && n.pitch - (before?.pitch ?? 220)), 60, 400),
      loud: p.pick("note loud", 3, n?.loud),
      bend: [0, 1, 2, 3].map((k) => p.signed(`bend ${k}`, n?.bend[k])),
    };
  });
  const shift = clamp(p.signed("shift", s?.shift), -5, 5);

  let voice: VoiceSketch | null = null;
  if (p.flag("voice", s && s.voice !== null)) {
    const v = s?.voice;
    voice = { overtones: Array.from({ length: 14 }, (_, i) => p.pick(i < 4 ? "low tone" : "high tone", 4, v?.overtones[i])), air: p.even(3, v?.air) };
  }

  const taps: Sent["taps"] = {};
  for (const id of sounds) if (p.flag("sketched", s && s.taps[id] !== undefined)) taps[id] = carryTap(p, s?.taps[id]);

  return { style, justMine, bpm, bars, key, scale, extras, harmony, drums, melody, bass, names, mix, strikes, notes, shift, taps, voice };
}

/** The coarsest way of counting that still hits every one of these places. */
function carryUnit(p: Pack, places: number[] | undefined): number {
  const fits = (unit: number) => places!.every((x) => Math.abs(x * unit - Math.round(x * unit)) < 0.02);
  return UNITS[p.pick("unit", 2, places && Math.max(0, UNITS.findIndex((u) => u === 12 || fits(u))))];
}

function carryNotes(p: Pack, name: string, total: number, first: number, own: Note[] | undefined): Note[] {
  const unit = carryUnit(p, own?.flatMap((n) => [n.step, n.length]));
  let end = 0;
  let from = -1;
  return list(p, name, 200, own, (n, before): Note => {
    const start = Math.max(0, end + p.signed(`${name} step`, n && Math.round(n.step * unit) - end));
    const length = 1 + p.count(`${name} length`, n && Math.max(0, Math.round(n.length * unit) - 1));
    end = start + length;
    const step = Math.min(total - 1 / unit, start / unit);
    const note: Note = {
      step,
      length: Math.min(total - step, length / unit),
      midi: clamp((before?.midi ?? first) + p.signed(`${name} pitch`, n && n.midi - (before?.midi ?? first)), 20, 100),
      velocity: p.pick(`${name} loud`, 3, n && Math.round(clamp(n.velocity, 0, 1) * 7)) / 7,
    };
    if (!p.flag(`${name} yours`, n && n.yours === true)) return note;
    note.yours = true;
    if (p.flag(`${name} heard`, n && n.from !== undefined)) from = note.from = p.flag(`${name} next`, n && n.from === from + 1) ? from + 1 : p.count("which", n?.from);
    return note;
  });
}

function carryWord(p: Pack, word: string | undefined): string {
  const known = p.pick("word", 5, word === undefined ? undefined : Math.max(0, WORDS.indexOf(word)));
  if (known > 0) return WORDS[known] ?? "sound";
  const bytes = list(p, "letters", 96, word === undefined ? undefined : [...new TextEncoder().encode(word)], (b): number => p.pick("letter", 8, b));
  return new TextDecoder().decode(Uint8Array.from(bytes)).replace(/\p{C}/gu, "").trim().slice(0, 24) || "sound";
}

function carryTap(p: Pack, t: TapSketch | undefined): TapSketch {
  const length = clamp(p.even(5, t && clamp(t.length, 2, 33) - 2) + 2, 2, 33);
  const tones = list(p, "tones", 15, t?.tones, (x): Tone => ({ pitch: p.even(8, x?.pitch), ring: p.pick("ring", 4, x?.ring), soft: p.pick("soft", 4, x?.soft), phase: p.even(3, x?.phase) }));
  const hiss: number[][] = [];
  for (let b = 0; b < BANDS; b++) {
    const row: number[] = [];
    for (let m = 0; m < MOMENTS_COUNT; m++) {
      // Close to what the band beside it does, or else to what it did a moment ago.
      const under = hiss[b - 1];
      const guess = m === 0 ? (under?.[0] ?? 8) : under ? clamp(row[m - 1] + under[m] - under[m - 1], 0, 15) : row[m - 1];
      row.push(clamp(guess + p.signed(m === 0 ? "hiss" : row[m - 1] === 15 ? "hush" : "fade", t && t.hiss[b][m] - guess), 0, 15));
    }
    hiss.push(row);
  }
  return { length, tones, hiss };
}

// ---- before and after ----

/** Seconds between sounds that are played one by one, in hundredths. */
const APART = 45;
const BEGIN = 20;

/** Turns what was recorded, all of it, into one performance: what a listener would have heard. */
function prepare(beat: Beat, rec: Recordings, sketches: Pick<Sketches, "taps" | "voice">): Sent {
  const song = songOf(beat);
  const used = (Object.keys(beat.names) as SoundId[]).filter((s) => s !== "voice" && sketches.taps[s]);
  const extras = used.filter(isExtra).sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  const main = rec.voice?.heard ?? rec.heard;
  const notes = rec.sketches && !rec.voice ? rec.sketches.notes.map((n) => ({ ...n })) : sketchNotes(main);

  const played = rec.voice ? [] : main.hits.map((h, i): Strike => ({ time: Math.round(h.time * 100), sound: soundAt(rec, i), loud: clamp(Math.round(h.velocity * 7), 1, 7) }));
  const strikes = played.filter((x) => used.includes(x.sound));
  /** Sounds that were recorded on their own are also played on their own: after the rest, or before a new hum. */
  const alone = used.filter((s) => !strikes.some((x) => x.sound === s));
  const order = strikes.map((x) => played.indexOf(x));
  let drums = song.drums.map((d) => ({ ...d, from: d.from === undefined || !order.includes(d.from) ? undefined : order.indexOf(d.from) }));

  const first = Math.min(...strikes.map((x) => x.time), ...notes.map((n) => n.start), 1e6);
  const last = Math.max(...strikes.map((x) => x.time + 15), ...notes.map((n) => n.start + n.length), 0);
  const wait = rec.voice ? alone.length * APART : 0;
  if (first < 1e6) {
    for (const x of strikes) x.time += BEGIN + wait - first;
    for (const n of notes) n.start += BEGIN + wait - first;
  }
  const pops = alone.map((sound, i): Strike => ({ time: BEGIN + (rec.voice || last === 0 ? 0 : last - first + 20) + i * APART, sound, loud: 6 }));
  const all = [...strikes, ...pops];
  pops.forEach((x, i) => {
    // The first place it is played in the beat is where it lands.
    const lands = drums.find((d) => d.yours && d.kind === x.sound);
    drums = drums.map((d) => (d === lands ? { ...d, from: strikes.length + i } : d));
  });
  return {
    style: beat.style,
    justMine: beat.justMine,
    bpm: song.bpm,
    bars: song.bars,
    key: song.key,
    scale: song.scale,
    extras,
    harmony: song.harmony,
    drums: drums.filter((d) => !isExtra(d.kind) || extras.includes(d.kind)),
    melody: song.melody.map((n) => (n.from !== undefined && n.from < notes.length ? n : { ...n, from: undefined })),
    bass: song.bass,
    names: Object.fromEntries(Object.entries(beat.names).filter(([id]) => id === "voice" || used.includes(id as SoundId))),
    mix: beat.mix,
    strikes: all,
    notes,
    shift: Math.round(main.shift / 12),
    taps: Object.fromEntries(used.map((s) => [s, sketches.taps[s]])),
    voice: sketches.voice,
  };
}

/** Rebuilds everything around what was sent: the other three styles, and the recording as it was drawn. */
function unwrap(s: Sent): Parcel {
  const style = STYLES[s.style];
  const inOrder = [...s.drums].sort((a, b) => a.step - b.step);
  const song: Song = {
    style: s.style,
    bpm: s.bpm,
    bars: s.bars,
    key: s.key,
    swing: style.swing,
    scale: s.scale,
    drums: inOrder,
    bass: s.bass,
    harmony: s.harmony,
    chords: playChords(s.harmony, s.key, style),
    melody: s.melody,
  };
  // The other styles are made fresh from what was played.
  const back = <T extends { step: number }>(e: T): T => ({ ...e, step: e.step / s.scale });
  const analysis: Analysis = {
    bpm: Math.round(s.bpm / s.scale),
    bars: Math.max(1, s.bars / s.scale),
    drums: inOrder.filter((d) => d.yours).map(back),
    melody: s.melody.map((n) => ({ ...back(n), length: n.length / s.scale })),
    key: s.key,
  };
  const taps = Object.keys(s.taps) as SoundId[];
  let beat = newBeat(analysis, s.voice ? [...taps, "voice"] : taps, s.style, s.names);
  const asSent = (b: Beat): Beat => ({ ...b, songs: { ...b.songs, [s.style]: song } });
  beat = asSent(beat);
  s.harmony.forEach((c, i) => c.yours && (beat = setChord(beat, i, c.degree)));
  beat = { ...asSent(beat), mix: s.mix, justMine: s.justMine };

  const ends = [...s.strikes.map((x) => x.time + 35), ...s.notes.map((n) => n.start + n.length + 5)];
  const seconds = clamp(Math.max(50, ...ends) / 100, 0.5, 24);
  const heard: Heard = {
    seconds,
    origin: 0,
    stepSeconds: 60 / analysis.bpm / 4,
    hits: s.strikes.map((x) => ({
      time: x.time / 100,
      end: (x.time + Math.max(2, (s.taps[x.sound]?.length ?? 11) - 9)) / 100,
      kind: (isExtra(x.sound) ? "snare" : x.sound) as KitKind,
      velocity: x.loud / 7,
    })),
    notes: s.notes.map((n) => ({ start: n.start / 100, end: (n.start + n.length) / 100, midi: n.pitch / 4 })),
    shift: s.shift * 12,
    line: lineOf(s.notes, seconds),
  };
  return { beat, heard, sketches: { taps: s.taps, voice: s.voice, notes: s.notes, sounds: s.strikes.map((x) => x.sound) } };
}
