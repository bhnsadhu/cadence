import { beforeAll, describe, expect, it } from "vitest";
import { sentence } from "../app/names";
import { analyze } from "../engine/analyze";
import { addSound, lengthOf, newBeat, setJustMine, setName, setStyle, songOf, type Beat, type SoundId } from "../engine/beat";
import { recording } from "../engine/fixtures/recording";
import { STYLE_ORDER } from "../engine/styles";
import type { Heard } from "../engine/types";
import { sentenceOf, tellStory, type Recordings, type Story } from "./story";

let beat: Beat;
let rec: Recordings;
const has = new Set<SoundId>(["kick", "snare", "voice"]);

beforeAll(() => {
  const take = recording();
  const analysis = analyze(take.samples, take.rate);
  beat = newBeat(analysis, [...has], "lofi", { kick: "knock", snare: "snap", voice: "hum" });
  rec = { take, heard: analysis.heard!, taps: {} };
});

const said = (story: Story) => sentenceOf(story).map((t) => t.text + t.after).join(" ");
/** The moment each blank is filled in. */
const filled = (story: Story) => Object.fromEntries(story.words.map((w) => [w.text, w.beats[0]]));

/** What has to be true of any clip. */
function check(story: Story) {
  const { snapAt, dropAt, endAt, seconds, heard, snapped, cues, words } = story;
  expect(snapAt).toBeGreaterThan(0);
  expect(dropAt).toBeGreaterThan(snapAt);
  expect(endAt).toBeGreaterThan(dropAt);
  expect(seconds).toBeGreaterThan(endAt);
  for (const c of cues) {
    expect(c.at).toBeGreaterThanOrEqual(0);
    expect(c.at).toBeLessThan(dropAt);
  }
  for (const w of words) expect(w.beats).toEqual([...w.beats].sort((a, b) => a - b));
  // Everything flies from where it was heard to where it is played, and stays the same kind of thing.
  expect(heard.hits.at(-1)?.time ?? 0).toBeLessThan(snapAt);
  for (const d of snapped.drums) if (d.from !== undefined) expect(heard.hits[d.from]).toBeDefined();
  for (const n of snapped.melody) if (n.from !== undefined) expect(heard.notes[n.from]).toBeDefined();
}

describe("the clip", () => {
  it("tells of the recording, the snap and the drop in every style, in about 20 seconds", () => {
    for (const style of STYLE_ORDER) {
      const story = tellStory(setStyle(beat, style), has, rec);
      check(story);
      expect(story.seconds).toBeGreaterThan(17);
      expect(story.seconds).toBeLessThan(27);
      // It plays whole rounds of the beat.
      const song = songOf(story.beat);
      expect(story.endAt - story.dropAt).toBeCloseTo((story.loops * lengthOf(song) * 15) / song.bpm, 6);
      for (const at of Object.values(filled(story))) expect(at).toBeLessThan(story.snapAt);
    }
  });

  it("fills in each word when that thing is first heard", () => {
    const story = tellStory(beat, has, rec);
    const at = filled(story);
    const first = (kind: string) => story.heard.hits.find((h) => h.kind === kind)!.time;
    expect(at.knock).toBe(first("kick"));
    expect(at.snap).toBe(first("snare"));
    expect(at.hum).toBe(story.heard.notes[0].start);
    // The same time between a knock and a snap as when they were recorded.
    const real = (kind: string) => rec.heard.hits.find((h) => h.kind === kind)!.time;
    expect(at.snap - at.knock).toBeCloseTo(real("snare") - real("kick"), 9);
  });

  it("says the title of the beat, blank by blank", () => {
    const story = tellStory(beat, has, rec);
    expect(said(story)).toBe(`Made out of ${sentence(beat.names)}.`);
    expect(said(tellStory(setJustMine(beat, true), has, rec))).toBe("Made out of nothing but a knock, a snap and a hum.");
    const long = tellStory(setName(beat, "kick", "my old front door"), has, rec);
    expect(said(long)).toBe("Made out of my old front door, a snap and a hum.");
    expect(sentenceOf(long).filter((t) => t.word === 0).map((t) => t.text)).toEqual(["my", "old", "front", "door"]);
  });

  it("counts two sounds with one name as one thing", () => {
    const story = tellStory(setName(beat, "snare", "Knock"), has, rec);
    expect(said(story)).toBe("Made out of a knock and a hum.");
    expect(story.words[0].beats.length).toBeGreaterThan(rec.heard.hits.length);
  });

  it("shows a sound that was added later by itself, after the recording", () => {
    const { beat: b, kind } = addSound(beat, [{ step: 6, velocity: 0.8 }], "mug");
    const story = tellStory(b, new Set<SoundId>([...has, kind]), { ...rec, taps: { [kind]: new Float32Array(100) } });
    check(story);
    expect(said(story)).toBe("Made out of a knock, a snap, a mug and a hum.");
    const { mug } = filled(story);
    expect(mug).toBeGreaterThan(story.heard.notes.at(-1)!.end);
    expect(mug).toBeLessThan(story.snapAt);
    // Then it flies to the first place it is played.
    const lands = story.snapped.drums.find((d) => d.kind === kind)!;
    expect(story.heard.hits[lands.from!].time).toBe(mug);
  });

  it("starts with the taps when the tune was hummed again", () => {
    const story = tellStory(beat, has, { ...rec, voice: { take: rec.take, heard: rec.heard } });
    check(story);
    const at = filled(story);
    expect(at.knock).toBeLessThan(at.snap);
    expect(at.snap).toBeLessThan(at.hum);
    // The taps under the new hum belong to nobody, so they aren't drawn.
    expect(story.heard.hits).toHaveLength(2);
  });

  it("works with only taps and with only a hum", () => {
    const only = (heard: Partial<Heard>, sounds: SoundId[], names: Beat["names"]) => {
      const mine = new Set(sounds);
      const b = { ...beat, names, songs: { ...beat.songs, lofi: { ...beat.songs.lofi, drums: beat.songs.lofi.drums.map(({ from, ...d }) => (mine.has("kick") ? { ...d, from } : d)) } } };
      return tellStory(b, mine, { ...rec, heard: { ...rec.heard, ...heard } });
    };
    const taps = only({ notes: [], line: rec.heard.line.map((f) => ({ ...f, midi: null })) }, ["kick", "snare"], { kick: "knock", snare: "snap" });
    expect(said(taps)).toBe("Made out of a knock and a snap.");
    const hum = only({ hits: [] }, ["voice"], { voice: "hum" });
    check(hum);
    expect(said(hum)).toBe("Made out of a hum.");
    expect(filled(hum).hum).toBeLessThan(hum.snapAt);
  });
});
