import { describe, expect, it } from "vitest";
import {
  addHit,
  addSound,
  choiceAt,
  hitAt,
  isFull,
  lengthOf,
  MOST_ADDED,
  newBeat,
  placeSound,
  putNote,
  removeHits,
  removeNote,
  removeSound,
  rowsOf,
  setChord,
  setHum,
  setKey,
  setTempo,
  songOf,
  suggestStyle,
  type Beat,
} from "./beat";
import { mulberry32 } from "./dsp";
import { EXAMPLE } from "./fixtures/example";
import { STYLE_ORDER } from "./styles";
import { scalePitchClasses } from "./theory";
import type { Analysis, Note, Song } from "./types";

/** Throws when anything tries to change it. */
function frozen<T>(x: T): T {
  if (typeof x === "object" && x !== null && !Object.isFrozen(x)) Object.values(Object.freeze(x)).forEach(frozen);
  return x;
}

const PLAYED: Analysis = { ...EXAMPLE, drums: EXAMPLE.drums.map((d) => ({ ...d, yours: true })), melody: EXAMPLE.melody.map((n) => ({ ...n, yours: true })) };
const start = (style: Beat["style"] = "lofi") => frozen(newBeat(PLAYED, ["kick", "snare", "voice"], style, { kick: "knock", snare: "snap", voice: "hum" }, "test"));

const steps = (song: Song, kind: string) => song.drums.filter((d) => d.kind === kind).map((d) => d.step);
const overlaps = (notes: Note[]) => notes.some((n, i) => i > 0 && notes[i - 1].step + notes[i - 1].length > n.step + 1e-9);
/** Cadence's own bass may step outside the key on its way to the next chord. */
const inKey = (song: Song) => [...song.melody, ...song.bass.filter((n) => n.yours)].every((n) => scalePitchClasses(song.key).includes(n.midi % 12));
const chords = (song: Song) => song.chords.map((c) => c.name);

describe("editing a beat", () => {
  it("leaves the beat from before as it was, so undo can go back to it", () => {
    const b = start();
    const after = [
      addHit(b, "hat", 3),
      removeHits(b, "kick", 0),
      putNote(b, "melody", { step: 5, length: 4, midi: 71 }).beat,
      removeNote(b, "bass", 0),
      addSound(b, [{ step: 2, velocity: 1 }], "mug").beat,
      setKey(b, { tonic: 2, mode: "major" }),
      setChord(b, 0, 4),
      setHum(b, { ...PLAYED, melody: PLAYED.melody.slice(0, 3) }),
      setTempo(b, 99),
    ];
    // `b` is frozen all the way down, so getting here means nothing wrote to it.
    for (const a of after) expect(a).not.toEqual(b);
  });

  it("carries what is yours into every style and leaves Cadence's own hits there", () => {
    const b = start();
    const added = (s: Song) => s.drums.filter((d) => !d.yours);
    const changed = addHit(b, "snare", 6.5);
    for (const id of STYLE_ORDER) {
      const song = changed.songs[id];
      expect(steps(song, "snare")).toContain(6.5 * song.scale);
      expect(added(song)).toEqual(added(b.songs[id]));
    }
  });

  it("puts one hit where one is asked for, and takes out a whole roll", () => {
    const twice = addHit(addHit(start(), "hat", 1), "hat", 1.1);
    expect(steps(songOf(twice), "hat").filter((s) => s >= 1 && s < 2)).toEqual([1.1]);

    const roll = [4, 4.33, 4.67].reduce((b, s) => addHit(b, "openhat", s), start("trap"));
    expect(hitAt(songOf(roll), "hat", 4)).toBeDefined();
    const none = removeHits(roll, "hat", 4);
    expect(hitAt(songOf(none), "hat", 4)).toBeUndefined();
    expect(songOf(none).drums.length).toBeLessThan(songOf(roll).drums.length - 2);
  });

  it("ignores a hit outside the loop", () => {
    const b = start();
    expect(addHit(b, "kick", -1)).toBe(b);
    expect(addHit(b, "kick", lengthOf(songOf(b)))).toBe(b);
  });

  it("gives each added sound a row of its own and fills the gap when one goes", () => {
    const one = addSound(start(), [{ step: 2, velocity: 0.8 }], "mug");
    const two = addSound(one.beat, [{ step: 5, velocity: 0.8 }], "keys");
    expect([one.kind, two.kind]).toEqual(["extra1", "extra2"]);
    expect(rowsOf(two.beat)).toEqual(["melody", "chords", "hat", "snare", "kick", "extra1", "extra2", "bass"]);
    const left = removeSound(two.beat, "extra1");
    expect(rowsOf(left)).not.toContain("extra1");
    for (const id of STYLE_ORDER) expect(steps(left.songs[id], "extra1")).toEqual([]);
    expect(addSound(left, [{ step: 9, velocity: 0.8 }], "pen").kind).toBe("extra1");
  });

  it("keeps the row of an added sound while its hits are being moved", () => {
    const { beat, kind } = addSound(start(), [{ step: 2, velocity: 0.8 }], "mug");
    const empty = removeHits(beat, kind, 2);
    expect(steps(songOf(empty), kind)).toEqual([]);
    expect(rowsOf(empty)).toContain(kind);
    expect(addSound(empty, [{ step: 9, velocity: 0.8 }], "pen").kind).toBe("extra2");
  });

  it("has room for eight added sounds", () => {
    let b: Beat = start();
    for (let i = 0; i < MOST_ADDED; i++) {
      expect(isFull(b)).toBe(false);
      b = addSound(b, [{ step: i, velocity: 0.8 }], "pen").beat;
    }
    expect(isFull(b)).toBe(true);
    expect(isFull(removeSound(b, "extra3"))).toBe(false);
  });

  it("keeps the tempo within reason", () => {
    expect([20, 91.6, 900].map((bpm) => songOf(setTempo(start(), bpm)).bpm)).toEqual([50, 92, 200]);
  });
});

describe("moving notes", () => {
  it("never lets two overlap, leave the loop or leave the key, whatever is done", () => {
    const r = mulberry32(11);
    let b = start();
    for (let i = 0; i < 400; i++) {
      const voice = r() < 0.6 ? "melody" : "bass";
      const notes = songOf(b)[voice];
      const pick = notes.length && r() < 0.7 ? Math.floor(r() * notes.length) : undefined;
      if (pick !== undefined && r() < 0.15) {
        b = removeNote(b, voice, pick);
        continue;
      }
      const to = { step: Math.round(r() * 80) / 2 - 4, length: Math.round(r() * 24) / 2, midi: Math.round(20 + r() * 80) };
      const put = putNote(b, voice, to, pick);
      b = put.beat;
      const song = songOf(b);
      expect(song[voice][put.index]).toMatchObject({ yours: true });
      expect(overlaps(song[voice])).toBe(false);
      expect(inKey(song)).toBe(true);
      for (const n of song[voice]) {
        expect(n.step).toBeGreaterThanOrEqual(0);
        expect(n.length).toBeGreaterThan(0);
        expect(n.step + n.length).toBeLessThanOrEqual(lengthOf(song));
      }
    }
  });

  it("cuts the note before and pushes the one after", () => {
    const { beat } = putNote(start(), "melody", { step: 2, length: 2, midi: 81 });
    expect(songOf(beat).melody.slice(0, 3).map((n) => [n.step, n.length, n.midi])).toEqual([[0, 2, 69], [2, 2, 81], [4, 2, 72]]);
  });
});

describe("key and chords", () => {
  it("goes to another key and back without a trace", () => {
    const b = start();
    const there = setKey(b, { tonic: 1, mode: "minor" });
    const major = setKey(there, { tonic: 6, mode: "major" });
    const back = setKey(major, songOf(b).key);
    for (const id of STYLE_ORDER) {
      expect(inKey(there.songs[id])).toBe(true);
      expect(inKey(major.songs[id])).toBe(true);
      expect(back.songs[id].melody).toEqual(b.songs[id].melody);
      expect(chords(back.songs[id])).toEqual(chords(b.songs[id]));
    }
  });

  it("stays in the same octave when someone tries every key", () => {
    const b = start();
    expect(setKey(b, { ...songOf(b).key })).toBe(b);
    let on = b;
    for (let tonic = 0; tonic <= 12; tonic++) {
      on = setKey(on, { tonic: (9 + tonic) % 12, mode: "minor" });
      expect(Math.abs(songOf(on).melody[0].midi - songOf(b).melody[0].midi)).toBeLessThanOrEqual(6);
    }
    expect(songOf(on).melody).toEqual(songOf(b).melody);
  });

  it("bends the tune when minor becomes major, without jumping", () => {
    const b = start();
    const major = setKey(b, { ...songOf(b).key, mode: "major" });
    expect(inKey(songOf(major))).toBe(true);
    songOf(major).melody.forEach((n, i) => expect(Math.abs(n.midi - songOf(b).melody[i].midi)).toBeLessThanOrEqual(1));
  });

  it("never leaves a sour chord behind, unless it was picked", () => {
    const b = start();
    // The G in A minor would turn into a diminished chord in A major.
    expect(chords(songOf(b))).toContain("G9");
    const major = setKey(b, { ...songOf(b).key, mode: "major" });
    for (const id of STYLE_ORDER) for (const name of chords(major.songs[id])) expect(name).not.toMatch(/b5|dim/);
    expect(chords(songOf(major))).toContain("E9");
    expect(chords(songOf(setChord(major, 0, 6)))[0]).toBe("G#m9b5");
  });

  it("changes a chord at the same moment in every style, with the bass under it", () => {
    const b = start();
    const at = songOf(b).harmony[2];
    const next = setChord(b, 2, 5);
    for (const id of STYLE_ORDER) {
      const song = next.songs[id];
      const here = song.harmony[choiceAt(song, (at.step / songOf(b).scale) * song.scale)];
      expect(here).toMatchObject({ degree: 5, yours: true });
      const root = scalePitchClasses(song.key)[5];
      const under = song.bass.find((n) => n.step >= here.step && n.step < here.step + here.length);
      expect(under && under.midi % 12).toBe(root);
    }
  });
});

describe("recording more", () => {
  it("fits a new hum to the key and the grid of the beat", () => {
    const b = start();
    // The same tune, hummed three semitones higher.
    const higher: Analysis = { ...PLAYED, key: { tonic: 0, mode: "minor" }, melody: PLAYED.melody.map((n) => ({ ...n, midi: n.midi + 3 })) };
    const next = setHum(b, higher);
    expect(songOf(next).melody.map((n) => [n.step, n.midi])).toEqual(songOf(b).melody.map((n) => [n.step, n.midi]));
    for (const id of STYLE_ORDER) expect(inKey(next.songs[id])).toBe(true);
  });

  it("fits a tune in every style when there were only taps before", () => {
    const taps: Analysis = { ...PLAYED, melody: [], key: null };
    for (const style of STYLE_ORDER) {
      const b = newBeat(taps, ["kick", "snare"], style, {});
      const { key } = songOf(b);
      const root = 60 + key.tonic;
      for (const next of [setHum(b, PLAYED), putNote(b, "melody", { step: 0, length: 4, midi: root }).beat]) {
        for (const id of STYLE_ORDER) {
          expect(next.songs[id].key).toEqual(key);
          expect(next.songs[id].melody.length).toBeGreaterThan(0);
          expect(inKey(next.songs[id])).toBe(true);
        }
      }
    }
  });

  it("keeps the chords the user picked and moves the others", () => {
    const b = setChord(start(), 1, 3);
    const other: Analysis = { ...PLAYED, melody: [{ step: 0, length: 32, midi: 71, velocity: 0.9 }] };
    expect(songOf(setHum(b, other)).harmony[1]).toMatchObject({ degree: 3, yours: true });
  });

  it("changes nothing when there was no tune in it", () => {
    const b = start();
    expect(setHum(b, { bpm: 90, bars: 1, drums: [], melody: [], key: null })).toBe(b);
  });

  it("finds a gap for a single tap and keeps a rhythm that was tapped", () => {
    const b = start();
    const heard = (n: number) => ({ hits: Array.from({ length: n }) }) as unknown as Analysis["heard"];
    const once = placeSound(b, { bpm: 90, bars: 1, melody: [], key: null, drums: [{ step: 0, kind: "kick", velocity: 1 }], heard: heard(1) });
    expect(once.map((s) => s.step)).toEqual([once[0].step, once[0].step + 16]);
    for (const s of once) expect(songOf(b).drums.some((d) => d.kind !== "hat" && Math.abs(d.step - s.step) < 1)).toBe(false);

    const rhythm = placeSound(b, { bpm: 86, bars: 1, melody: [], key: null, heard: heard(3), drums: [0, 3, 6].map((step) => ({ step, kind: "kick" as const, velocity: 1 })) });
    expect(rhythm.map((s) => s.step)).toEqual([0, 3, 6, 16, 19, 22]);
  });

  it("starts in the style the tempo belongs to", () => {
    const at = (bpm: number) => suggestStyle({ ...EXAMPLE, bpm });
    expect([66, 80, 96, 124].map(at)).toEqual(["trap", "lofi", "boombap", "house"]);
  });
});
