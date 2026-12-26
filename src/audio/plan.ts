import { lengthOf, mixOf, rowsOf, songOf, soundsFor, type Beat, type SoundId } from "../engine/beat";
import type { KitKind, RowId, StyleId } from "../engine/types";
import type { Wear } from "../sound/dress";
import type { Part } from "../sound/instruments";
import type { SungNote } from "../sound/voice";

/** A sound to have ready before the beat plays. */
export type Asset =
  | { make: "kit"; style: StyleId; drum: KitKind }
  | { make: "tap"; sound: SoundId; as: Wear }
  | { make: "notes"; style: StyleId; part: Part; midis: number[]; seconds: number }
  | { make: "sung"; notes: SungNote[]; seconds: number }
  | { make: "choir"; midis: number[]; seconds: number }
  | { make: "low"; midi: number; seconds: number };

/** One thing to play: which sound, when in the loop, how loud. */
export interface Play {
  step: number;
  row: RowId;
  mine: boolean;
  asset: Asset;
  gain: number;
  /** Playback speed. A hair off for each hit, the way hands are. */
  rate: number;
  /** Seconds it is meant to last, or 0 for a hit that just rings out. */
  seconds: number;
}

/** Which of the user's sounds exist. */
export type Mine = ReadonlySet<SoundId>;

/**
 * Swing: the second 16th of each pair comes late. Straight steps go in, played ones come out, and
 * strokes between the steps bend along.
 */
export function swung(step: number, swing: number): number {
  const pair = Math.floor(step / 2) * 2;
  const at = step - pair;
  return pair + (at <= 1 ? at * (1 + swing) : 1 + swing + (at - 1) * (1 - swing));
}

/** The other way round: which step is being drawn while this one is heard. */
export function unswung(step: number, swing: number): number {
  const pair = Math.floor(step / 2) * 2;
  const at = step - pair;
  return pair + (at <= 1 + swing ? at / (1 + swing) : 1 + (at - 1 - swing) / (1 - swing));
}

const db = (v: number) => 10 ** (v / 20);
const ms = (s: number) => Math.round(s * 1000) / 1000;

/** Works out everything the current beat has to play, in order. */
export function plan(beat: Beat, mine: Mine): Play[] {
  const song = songOf(beat);
  const total = lengthOf(song);
  const stepSeconds = 60 / song.bpm / 4;
  const time = (step: number) => swung(step, song.swing) * stepSeconds;
  const spanOf = (e: { step: number; length: number }) => ms(time(Math.min(total, e.step + e.length)) - time(e.step));
  const plays: Play[] = [];

  for (const row of rowsOf(song)) {
    const mix = mixOf(beat, row);
    if (!mix.on) continue;
    const own = soundsFor(row).find((s) => mine.has(s));
    const source = beat.justMine ? "mine" : own === undefined ? "kit" : mix.source;
    const useMine = source !== "kit" && own !== undefined;
    const useKit = source !== "mine";
    const level = db(mix.level);
    const add = (step: number, isMine: boolean, asset: Asset, gain: number, seconds = 0, rate = 1) =>
      plays.push({ step, row, mine: isMine, asset, gain: gain * level, rate, seconds });

    if (row === "chords") {
      for (const c of song.chords) {
        const seconds = spanOf(c);
        if (useKit) add(c.step, false, { make: "notes", style: song.style, part: "keys", midis: c.midis, seconds }, c.velocity, seconds);
        if (useMine) add(c.step, true, { make: "choir", midis: c.midis, seconds }, c.velocity * (useKit ? 0.7 : 1), seconds);
      }
    } else if (row === "bass") {
      for (const n of song.bass) {
        const seconds = spanOf(n);
        if (useKit) add(n.step, false, { make: "notes", style: song.style, part: "bass", midis: [n.midi], seconds }, n.velocity, seconds);
        if (useMine) add(n.step, true, { make: "low", midi: n.midi, seconds }, n.velocity * (useKit ? 0.6 : 1), seconds);
      }
    } else if (row === "melody") {
      if (useKit) {
        for (const n of song.melody) {
          const seconds = spanOf(n);
          add(n.step, false, { make: "notes", style: song.style, part: "lead", midis: [n.midi], seconds }, n.velocity * (useMine ? 0.5 : 1), seconds);
        }
      }
      if (useMine) {
        // Notes that touch are sung in one breath.
        let phrase: typeof song.melody = [];
        const breathe = () => {
          const first = phrase[0];
          if (!first) return;
          const start = time(first.step);
          const notes = phrase.map((n) => ({ start: ms(time(n.step) - start), seconds: spanOf(n), midi: n.midi, velocity: n.velocity, from: n.from }));
          const end = notes.at(-1)!;
          const seconds = ms(end.start + end.seconds);
          add(first.step, true, { make: "sung", notes, seconds: ms(seconds + 0.08) }, 1, seconds);
          phrase = [];
        };
        for (const n of song.melody) {
          const last = phrase.at(-1);
          if (last && n.step - last.step - last.length > 0.05) breathe();
          phrase.push(n);
        }
        breathe();
      }
    } else {
      const hits = song.drums.filter((d) => d.kind === row || (row === "hat" && d.kind === "openhat"));
      for (const h of hits) {
        const gain = h.velocity ** 1.4;
        // Nobody hits a thing exactly the same way twice.
        const human = 1 + 0.012 * Math.sin(h.step * 12.9898 + 4.1);
        if (useKit && !isOwnRow(h.kind)) add(h.step, false, { make: "kit", style: song.style, drum: h.kind as KitKind }, gain * (useMine && row !== "kick" ? 0.6 : 1), 0, human);
        // Next to the real drum a tap can be itself. Alone, or standing in for another, it has to be the drum.
        if (useMine) add(h.step, true, { make: "tap", sound: own, as: isOwnRow(row) || (useKit && own === row) ? "plain" : (row as Wear) }, gain, 0, human);
      }
    }
  }
  return plays.sort((a, b) => a.step - b.step);
}

/** One note on its own, for hearing it while it is being moved. */
export function oneNote(beat: Beat, mine: Mine, voice: "melody" | "bass", midi: number): Play {
  const own = soundsFor(voice).some((s) => mine.has(s)) && (beat.justMine || mixOf(beat, voice).source !== "kit");
  const seconds = 0.4;
  const asset: Asset = own
    ? voice === "melody"
      ? { make: "sung", notes: [{ start: 0, seconds, midi, velocity: 0.9 }], seconds: seconds + 0.08 }
      : { make: "low", midi, seconds }
    : { make: "notes", style: beat.style, part: voice === "melody" ? "lead" : "bass", midis: [midi], seconds };
  return { step: 0, row: voice, mine: own, asset, gain: 0.9 * db(mixOf(beat, voice).level), rate: 1, seconds };
}

/** Eight taps that come faster and faster, right before the drop. */
export function fillFor(beat: Beat, mine: Mine): Play[] {
  const own = (["snare", "kick", "hat"] as const).find((s) => mine.has(s));
  return [-16, -12, -8, -6, -4, -3, -2, -1.5, -1, -0.5].map((step, i) => ({
    step,
    row: "snare",
    mine: own !== undefined,
    asset: own ? { make: "tap", sound: own, as: "plain" } : { make: "kit", style: beat.style, drum: "snare" },
    gain: 0.25 + 0.06 * i,
    rate: 1 + 0.012 * i,
    seconds: 0,
  }));
}

const isOwnRow = (kind: string) => kind.startsWith("extra");

/** A name for a sound, the same for the same sound. */
export const nameOf = (a: Asset): string => JSON.stringify(a);
