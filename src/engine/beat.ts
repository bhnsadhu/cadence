import { arrange, buildBass, findHarmony, fitTempo, playChords } from "./arrange";
import { STYLES, STYLE_ORDER } from "./styles";
import { scalePitchClasses, snapToKey } from "./theory";
import type { Analysis, Choice, DrumHit, DrumKind, ExtraKind, Key, KitKind, Note, RowId, Song, StyleId } from "./types";
import { STEPS_PER_BAR } from "./types";

/** Whose sound a row plays: what the user recorded, Cadence's own, or both together. */
export type Source = "mine" | "kit" | "both";

export interface RowMix {
  source: Source;
  /** Louder or quieter than normal, in decibels. */
  level: number;
  on: boolean;
}

/** Something the user made a sound with: a tap that became a drum, or their voice. */
export type SoundId = "kick" | "snare" | "hat" | "voice" | ExtraKind;

/**
 * A beat the user is working on. Every edit returns a new one, so undo is just going back.
 * It exists in all four styles at once: what is yours follows you into each of them, and what
 * Cadence added belongs to the style it was added for.
 */
export interface Beat {
  id: string;
  made: number;
  style: StyleId;
  songs: Record<StyleId, Song>;
  /** What the user made each sound with: "a knock", "my keys". */
  names: Partial<Record<SoundId, string>>;
  mix: Partial<Record<RowId, RowMix>>;
  /** Plays only what the user recorded, and nothing of Cadence's. */
  justMine: boolean;
  /** How many semitones the tune is away from where it was hummed. */
  moved?: number;
}

const EVEN: RowMix = { source: "both", level: 0, on: true };

export function newBeat(analysis: Analysis, sounds: SoundId[], style: StyleId, names: Beat["names"], id = newId()): Beat {
  // Nobody hears a key in taps. All styles take the one this style likes, so a tune added later fits in every one.
  const inKey = { ...analysis, key: analysis.key ?? STYLES[style].defaultKey };
  const songs = Object.fromEntries(STYLE_ORDER.map((s) => [s, arrange(inKey, s)])) as Record<StyleId, Song>;
  const mix: Beat["mix"] = { chords: { ...EVEN, source: "kit" }, bass: { ...EVEN, source: "kit" } };
  for (const row of ["kick", "snare", "hat"] as const) if (!sounds.includes(row)) mix[row] = { ...EVEN, source: "kit" };
  if (!sounds.includes("voice")) mix.melody = { ...EVEN, source: "kit" };
  return { id, made: Date.now(), style, songs, names, mix, justMine: false };
}

const newId = () => Math.random().toString(36).slice(2, 10);

export const songOf = (b: Beat): Song => b.songs[b.style];
export const mixOf = (b: Beat, row: RowId): RowMix => b.mix[row] ?? EVEN;
export const lengthOf = (s: Song): number => s.bars * STEPS_PER_BAR;

/** The rows a beat has, top to bottom. Added sounds sit under the kit, and stay there while they have no hits. */
export function rowsOf(b: Beat): RowId[] {
  const added = (Object.keys(b.names) as SoundId[]).filter(isExtra).sort();
  return ["melody", "chords", "hat", "snare", "kick", ...added, "bass"];
}

/** With more rows than this they get too thin to touch. */
export const MOST_ADDED = 8;
export const isFull = (b: Beat): boolean => rowsOf(b).filter(isExtra).length >= MOST_ADDED;

export const isExtra = (kind: string): kind is ExtraKind => kind.startsWith("extra");

export const setStyle = (b: Beat, style: StyleId): Beat => ({ ...b, style });
export const setJustMine = (b: Beat, justMine: boolean): Beat => ({ ...b, justMine });
export const setName = (b: Beat, sound: SoundId, name: string): Beat => ({ ...b, names: { ...b.names, [sound]: name } });
export const setMix = (b: Beat, row: RowId, change: Partial<RowMix>): Beat => ({ ...b, mix: { ...b.mix, [row]: { ...mixOf(b, row), ...change } } });

const edit = (b: Beat, change: Partial<Song>): Beat => ({ ...b, songs: { ...b.songs, [b.style]: { ...songOf(b), ...change } } });

export function setTempo(b: Beat, bpm: number): Beat {
  return edit(b, { bpm: Math.min(200, Math.max(50, Math.round(bpm))) });
}

// ---- taps ----

/** The hit a click on this 16th means. Rolls sit between the steps, so close counts. */
export function hitAt(song: Song, row: RowId, step: number): DrumHit | undefined {
  const kinds: string[] = row === "hat" ? ["hat", "openhat"] : [row];
  return song.drums.find((d) => kinds.includes(d.kind) && d.step >= step - 0.25 && d.step < step + 0.75);
}

export function addHit(b: Beat, kind: DrumKind, step: number, velocity = 0.85): Beat {
  const song = songOf(b);
  if (step < 0 || step >= lengthOf(song)) return b;
  const rest = song.drums.filter((d) => !(d.kind === kind && Math.abs(d.step - step) < 0.25));
  return share(edit(b, { drums: inOrder([...rest, { step, kind, velocity, yours: true }]) }));
}

/** Takes out what is on this 16th, including the extra strokes of a roll. */
export function removeHits(b: Beat, row: RowId, step: number): Beat {
  let song = songOf(b);
  let gone = hitAt(song, row, step);
  while (gone) {
    song = { ...song, drums: song.drums.filter((d) => d !== gone) };
    gone = hitAt(song, row, step);
  }
  return share(edit(b, { drums: song.drums }));
}

/** Adds a row for a sound that was recorded on its own, with hits on the 16ths of this beat. */
export function addSound(b: Beat, steps: { step: number; velocity: number }[], name: string): { beat: Beat; kind: ExtraKind } {
  const used = new Set(rowsOf(b));
  let n = 1;
  while (used.has(`extra${n}`)) n++;
  const kind: ExtraKind = `extra${n}`;
  const hits = steps.map((s) => ({ ...s, kind, yours: true }));
  const beat = share(edit(b, { drums: inOrder([...songOf(b).drums, ...hits]) }));
  return { kind, beat: { ...beat, names: { ...beat.names, [kind]: name }, mix: { ...beat.mix, [kind]: { ...EVEN, source: "mine" } } } };
}

export function removeSound(b: Beat, kind: ExtraKind): Beat {
  const songs = { ...b.songs };
  for (const s of STYLE_ORDER) songs[s] = { ...songs[s], drums: songs[s].drums.filter((d) => d.kind !== kind) };
  const names = { ...b.names };
  delete names[kind];
  return { ...b, songs, names };
}

// ---- notes ----

export type Voice = "melody" | "bass";

const LOWEST: Record<Voice, number> = { melody: 45, bass: 24 };
const HIGHEST: Record<Voice, number> = { melody: 88, bass: 55 };

/** Puts a note in, or changes the one at `index`. Notes never overlap: later ones are cut or pushed out. */
export function putNote(b: Beat, voice: Voice, note: Pick<Note, "step" | "length" | "midi">, index?: number): { beat: Beat; index: number } {
  const song = songOf(b);
  const total = lengthOf(song);
  const old = index === undefined ? undefined : song[voice][index];
  const step = Math.min(total - 0.5, Math.max(0, note.step));
  const placed: Note = {
    velocity: 0.8,
    ...old,
    step,
    length: Math.min(total - step, Math.max(0.5, note.length)),
    midi: Math.min(HIGHEST[voice], Math.max(LOWEST[voice], snapToKey(note.midi, song.key))),
    yours: true,
  };
  const end = placed.step + placed.length;
  const others = song[voice].flatMap((n, i): Note[] => {
    if (i === index || (n.step >= placed.step && n.step + n.length <= end)) return [];
    if (n.step < placed.step && n.step + n.length > placed.step) return [{ ...n, length: placed.step - n.step }];
    if (n.step >= placed.step && n.step < end) return [{ ...n, step: end, length: n.step + n.length - end }];
    return [n];
  });
  const notes = [...others, placed].sort((x, y) => x.step - y.step);
  return { beat: share(edit(b, { [voice]: notes })), index: notes.indexOf(placed) };
}

export function removeNote(b: Beat, voice: Voice, index: number): Beat {
  return share(edit(b, { [voice]: songOf(b)[voice].filter((_, i) => i !== index) }));
}

/**
 * A new hum takes over the melody. Nobody hums in a particular key or at a particular tempo without
 * hearing one, so it is moved to the key and the grid of the beat.
 */
export function setHum(b: Beat, hum: Analysis): Beat {
  const { melody, moved } = fitHum(hum, songOf(b));
  if (melody.length === 0) return b;
  const next = { ...share(edit(b, { melody })), moved };
  const songs = { ...next.songs };
  for (const id of STYLE_ORDER) {
    const song = songs[id];
    const fresh = findHarmony(song.melody, song.bars, song.key, STYLES[id]);
    // Chords the user picked stay. The others move to suit the new tune.
    const harmony = song.harmony.map((c, i) => (c.yours ? c : { ...c, degree: fresh[i]?.degree ?? c.degree }));
    songs[id] = reharmonize(song, harmony, song.key);
  }
  return { ...next, songs };
}

/** The short way round to a note with the same name, never more than half an octave. */
function shortest(semitones: number): number {
  const up = ((semitones % 12) + 12) % 12;
  return up > 6 ? up - 12 : up;
}

function fitHum(hum: Analysis, song: Song): { melody: Note[]; moved: number } {
  if (!hum.key) return { melody: [], moved: 0 };
  // Compare the keys in the same mode: A minor and C major share their notes.
  const home = hum.key.mode === song.key.mode ? hum.key.tonic : (hum.key.tonic + (song.key.mode === "minor" ? 9 : 3)) % 12;
  const moved = shortest(song.key.tonic - home);
  const { events, length } = ontoGrid(hum, hum.melody, song);
  const total = lengthOf(song);
  const melody: Note[] = [];
  for (let from = 0; from < total; from += length) {
    for (const n of events) {
      const step = from + n.step;
      if (step < total) melody.push({ ...n, step, length: Math.min(n.length, total - step), midi: snapToKey(n.midi + moved, song.key), yours: true });
    }
  }
  return { melody, moved };
}

/** Counts a recording in steps of this beat. Something hummed at half the speed takes twice as many. */
function ontoGrid<T extends { step: number; length?: number }>(a: Analysis, events: T[], song: Song): { events: T[]; length: number } {
  const ratio = song.bpm / a.bpm;
  const k = ratio > 1.5 ? 2 : ratio < 0.67 ? 0.5 : 1;
  return {
    events: events.map((e) => ({ ...e, step: e.step * k, ...(e.length === undefined ? null : { length: Math.max(0.5, e.length * k) }) })),
    length: Math.max(STEPS_PER_BAR, a.bars * STEPS_PER_BAR * k),
  };
}

/** Where a newly recorded sound goes: the rhythm it was tapped in, or for a single tap, a gap that suits it. */
export function placeSound(b: Beat, a: Analysis): { step: number; velocity: number }[] {
  const song = songOf(b);
  const total = lengthOf(song);
  const taps = a.heard?.hits.length ?? 0;
  const out = new Map<number, number>();
  if (taps < 2) {
    const crowd = (at: number) => song.drums.filter((d) => Math.abs((d.step % 16) - at) < 1 && d.kind !== "hat").length;
    const spot = [14, 6, 10, 3, 2].reduce((best, s) => (crowd(s) < crowd(best) ? s : best));
    for (let s = spot; s < total; s += STEPS_PER_BAR) out.set(s, 0.85);
  } else {
    const { events, length } = ontoGrid(a, a.drums, song);
    for (let from = 0; from < total; from += length) {
      for (const d of events) if (from + d.step < total) out.set(from + d.step, Math.max(d.velocity, out.get(from + d.step) ?? 0));
    }
  }
  return [...out].map(([step, velocity]) => ({ step, velocity })).sort((x, y) => x.step - y.step);
}

/** The style this tempo already belongs to, so the first beat they hear is close to what they played. */
export function suggestStyle(a: Analysis): StyleId {
  const order: StyleId[] = ["lofi", "boombap", "trap", "house"];
  const away = (id: StyleId) => {
    const fit = fitTempo(a, STYLES[id]);
    return Math.abs(Math.log2(fit.bpm / (a.bpm * fit.scale))) + (fit.scale === 1 ? 0 : 0.02);
  };
  return order.reduce((best, id) => (away(id) < away(best) - 1e-9 ? id : best));
}

// ---- harmony ----

export function choiceAt(song: Song, step: number): number {
  return song.harmony.findIndex((c) => step >= c.step && step < c.step + c.length);
}

/** Changes a chord, in every style, and lets the bass follow it. */
export function setChord(b: Beat, index: number, degree: number): Beat {
  const here = songOf(b);
  const slot = here.harmony[index];
  if (!slot) return b;
  const from = slot.step / here.scale;
  const to = (slot.step + slot.length) / here.scale;
  const songs = { ...b.songs };
  for (const id of STYLE_ORDER) {
    const song = songs[id];
    const harmony = song.harmony.map((c): Choice => {
      const at = c.step / song.scale;
      return at >= from - 1e-6 && at < to - 1e-6 ? { ...c, degree, yours: true } : c;
    });
    songs[id] = reharmonize(song, harmony, song.key);
  }
  return { ...b, songs };
}

function reharmonize(song: Song, harmony: Choice[], key: Key): Song {
  const style = STYLES[song.style];
  const moved = (n: Note) => harmony.some((c, i) => c.degree !== song.harmony[i].degree && n.step >= c.step && n.step < c.step + c.length);
  // Bass notes the user placed stay, unless the chord under them changed.
  const kept = song.bass.filter((n) => n.yours && !moved(n));
  const fresh = buildBass(harmony, song.drums, song.bars, key, style).filter((n) => !kept.some((k) => n.step < k.step + k.length && k.step < n.step + n.length));
  return {
    ...song,
    key,
    harmony,
    chords: playChords(harmony, key, style),
    bass: [...kept, ...fresh].sort((x, y) => x.step - y.step),
  };
}

/** Moves the whole beat to another key. Switching between major and minor bends the tune to match. */
export function setKey(b: Beat, key: Key): Beat {
  const old = songOf(b).key;
  if (key.tonic === old.tonic && key.mode === old.mode) return b;
  // Measured from where it was hummed. From key to key, trying all of them would climb an octave.
  const was = b.moved ?? 0;
  const moved = shortest(key.tonic - old.tonic + was);
  const shift = moved - was;
  const before = scalePitchClasses(old);
  const after = scalePitchClasses(key);
  const move = (midi: number): number => {
    const degree = before.indexOf(((midi % 12) + 12) % 12);
    if (degree < 0) return snapToKey(midi + shift, key);
    // The same step of the other scale, near where it was.
    const plain = midi + shift;
    let to = plain - ((((plain - after[degree]) % 12) + 12) % 12);
    if (plain - to > 6) to += 12;
    return to;
  };
  const songs = { ...b.songs };
  for (const id of STYLE_ORDER) {
    const song = songs[id];
    const next = { ...song, melody: song.melody.map((n) => ({ ...n, midi: move(n.midi) })), bass: song.bass.map((n) => ({ ...n, midi: move(n.midi) })) };
    songs[id] = reharmonize(next, song.harmony, key);
  }
  return { ...b, songs, moved };
}

// ---- sharing between styles ----

/** Carries what is the user's from the current style into the other three. */
function share(b: Beat): Beat {
  const here = songOf(b);
  const mine = here.drums.filter((d) => d.yours);
  const songs = { ...b.songs };
  for (const id of STYLE_ORDER) {
    if (id === b.style) continue;
    const song = songs[id];
    const total = lengthOf(song);
    const k = song.scale / here.scale;
    // A loop that had to be repeated to fill two bars is longer than the others, so go round again.
    const spread = <T extends { step: number }>(events: T[], stretch: (e: T) => T): T[] => {
      const out: T[] = [];
      for (let from = 0; from < total; from += lengthOf(here) * k) {
        for (const e of events) if (from + e.step * k < total) out.push({ ...stretch(e), step: from + e.step * k });
      }
      return out;
    };
    const drums = spread(mine, (d) => ({ ...d }));
    const taken = new Set(drums.map((d) => `${d.kind}:${d.step}`));
    songs[id] = {
      ...song,
      drums: inOrder([...song.drums.filter((d) => !d.yours && !taken.has(`${d.kind}:${d.step}`)), ...drums]),
      melody: spread(here.melody, (n) => ({ ...n, length: Math.max(0.5, n.length * k) })),
    };
  }
  return { ...b, songs };
}

const inOrder = (drums: DrumHit[]) => [...drums].sort((a, b) => a.step - b.step);

/** Which of the user's sounds can play a row, best first. */
export function soundsFor(row: RowId): SoundId[] {
  if (isExtra(row)) return [row];
  switch (row) {
    case "melody":
    case "chords":
    case "bass":
      return ["voice", "kick", "snare", "hat"];
    case "kick":
      return ["kick", "snare", "hat", "voice"];
    case "snare":
      return ["snare", "hat", "kick", "voice"];
    case "hat":
      return ["hat", "snare", "kick", "voice"];
  }
}

export type { KitKind };
