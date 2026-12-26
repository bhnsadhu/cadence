import { beforeAll, describe, expect, it } from "vitest";
import { guessTap } from "../app/names";
import { analyze } from "../engine/analyze";
import {
  addHit,
  addSound,
  newBeat,
  putNote,
  removeHits,
  removeNote,
  setChord,
  setHum,
  setJustMine,
  setKey,
  setMix,
  setName,
  setStyle,
  setTempo,
  songOf,
  type Beat,
  type SoundId,
} from "../engine/beat";
import { recording } from "../engine/fixtures/recording";
import { STYLE_ORDER } from "../engine/styles";
import type { Analysis, DrumHit, Song } from "../engine/types";
import { JOBS } from "../sound/jobs";
import { playTap } from "../sound/sketch";
import { readLink, writeLink, type Parcel } from "./link";
import { tellStory, type Recordings } from "./story";

let beat: Beat;
let rec: Recordings;
let analysis: Analysis;
let has: Set<SoundId>;

/** What the page does with a recording. */
beforeAll(() => {
  const take = recording();
  analysis = analyze(take.samples, take.rate);
  const found = JOBS.open(take.samples, take.rate, analysis.heard!);
  has = new Set([...Object.keys(found.taps), "voice"] as SoundId[]);
  const names: Beat["names"] = {};
  for (const [id, bright] of Object.entries(found.taps)) names[id as SoundId] = guessTap(bright!, Object.values(names));
  beat = newBeat(analysis, [...has], "lofi", { ...names, voice: "hum" });
  rec = { take, heard: analysis.heard!, taps: {} };
});

const send = (b: Beat, r = rec) => writeLink(b, r, JOBS.sketch());

const drumsOf = (song: Song) =>
  [...song.drums]
    .sort((a, b) => a.step - b.step || a.kind.localeCompare(b.kind))
    .map((d: DrumHit) => ({ step: Math.round(d.step * 24) / 24 + 0, kind: d.kind, loud: Math.round(d.velocity * 15), yours: d.yours === true }));
const notesOf = (notes: Song["melody"]) => notes.map((n) => ({ step: n.step + 0, length: n.length, midi: n.midi, yours: n.yours === true }));

/** Checks everything that can be seen or heard of the beat on the screen. */
function expectSame(got: Parcel | null, b: Beat) {
  expect(got).not.toBeNull();
  const here = songOf(b);
  const there = songOf(got!.beat);
  expect(drumsOf(there)).toEqual(drumsOf(here));
  expect(notesOf(there.melody)).toEqual(notesOf(here.melody));
  expect(notesOf(there.bass)).toEqual(notesOf(here.bass));
  expect(there.chords.map((c) => [c.step, c.length, c.midis, c.name])).toEqual(here.chords.map((c) => [c.step, c.length, c.midis, c.name]));
  expect(there.harmony.map((c) => c.yours === true)).toEqual(here.harmony.map((c) => c.yours === true));
  const { bpm, bars, key, swing, scale, style } = here;
  expect(there).toMatchObject({ bpm, bars, key, swing, scale, style });
  expect(got!.beat.names).toEqual(b.names);
  expect(got!.beat.mix).toEqual(b.mix);
  expect(got!.beat.justMine).toBe(b.justMine);
}

/** The other person's page, in words. */
function describeParcel({ beat: b, heard, sketches }: Parcel): string {
  const song = songOf(b);
  const n = (x: number) => String(Math.round(x * 100) / 100);
  const tune = (notes: Song["melody"]) => notes.map((x) => `${n(x.step)}+${n(x.length)}:${x.midi}`).join(" ");
  const kinds = [...new Set(song.drums.map((d) => d.kind))];
  return [
    `${song.style}, ${song.bpm} bpm, ${song.bars} bars, key ${song.key.tonic} ${song.key.mode}, swing ${song.swing}${b.justMine ? ", only my sounds" : ""}`,
    `names: ${Object.entries(b.names).map(([id, name]) => `${id} ${name}`).join(", ")}`,
    ...kinds.map((kind) => `${kind}: ${song.drums.filter((d) => d.kind === kind).map((d) => `${n(d.step)}${d.yours ? "*" : ""}`).join(" ")}`),
    `tune: ${tune(song.melody)}`,
    `bass: ${tune(song.bass)}`,
    `chords: ${song.chords.map((c) => `${n(c.step)} ${c.name}`).join(", ")}`,
    `mix: ${Object.entries(b.mix).map(([row, m]) => `${row} ${m!.on ? m!.source : "off"} ${m!.level}`).join(", ")}`,
    `played: ${heard.hits.map((h, i) => `${n(h.time)} ${sketches.sounds[i]}`).join(", ")}`,
    `hummed: ${heard.notes.map((x) => `${n(x.start)}-${n(x.end)}:${n(x.midi)}`).join(" ")}`,
    ...Object.entries(sketches.taps).map(([id, t]) => `${id} sounds like: ${t!.length} long, ${t!.tones.map((x) => `${x.pitch}/${x.ring}/${x.soft}/${x.phase}`).join(" ")}, ${t!.hiss.map((row) => row.map((v) => v.toString(16)).join("")).join(" ")}`),
    `voice sounds like: ${sketches.voice ? `${sketches.voice.overtones.join(" ")}, air ${sketches.voice.air}` : "none"}`,
  ].join("\n");
}

describe("links from the first day", () => {
  // People keep these in their chats. If one of these tests fails, the way links are read was changed
  // and theirs are broken: give the new way a new version, and keep reading the old one.
  it("still open", () => {
    const code = "1JHnX0N1F2m7MLLxrTT0y63RszGcMLO2Bji2Jpv9RtGOCXwQf6dHKiWhbSpNP7QhpRHyRRgwl95bxDm70wv8ODOzXaXUUxTzUYapSEKCmwfJNA910kmmZXRVenzTqYwfhRNng2CuDo9bxbRrmUprtjhQLqmCn7FguygzTvbRtjtKSWz6DK45aNl2jFYeZIqwbMWkB8lt58TnH4WqjmdBdTVYrx1wnWagPQ311r3YF1Cz2vUOZXJQkZloBqCmAQm3DeUmdUClFE4hFDhtcPLqDwDilTdv6PawizHuV3lBNEFk8FEkcca1CSaaHqvl1KjZRYFPXTYaF4nBVQ4s";
    expect(describeParcel(readLink(code)!)).toMatchInlineSnapshot(`
      "lofi, 81 bpm, 2 bars, key 3 major, swing 0.2
      names: kick knock, snare snap, voice hum
      kick: 0* 7* 10* 16* 23* 26*
      hat: 0 2 4 6 8 10 11 12 14 16 18 20 22 24 26 27 28 30
      snare: 4* 12* 20* 28*
      tune: 0+1:53 2+1:58 4+2:62 6+1:65 8+2:70 10+1:65 12+1:58 14+5:63 19+2:60 24+1:67 26+2:72 28+2:67 30+2:62
      bass: 0+6:34 7+1:34 8+6:39 14+2:43 16+6:44 23+1:44 24+6:36 30+2:35
      chords: 0 Bb9, 8 Ebmaj9, 16 Abmaj9, 24 Cm9
      mix: chords kit 0, hat kit 0, bass kit 0
      played: 0.2 kick, 0.93 snare, 1.51 kick, 2.05 kick, 2.43 snare, 3.16 kick, 3.91 snare, 4.45 kick, 5.02 kick, 5.38 snare
      hummed: 0.28-0.39:53 0.61-0.86:58 0.87-1.18:62 1.27-1.49:65 1.68-2.03:70 2.1-2.33:66 2.43-2.64:59 2.79-3.75:63 3.76-4.13:61 4.62-4.78:67 4.96-5.32:72 5.39-5.67:67 5.71-6.04:62
      kick sounds like: 14 long, 104/6/4/2 122/5/4/6 72/10/8/4 108/9/8/1 111/10/9/6 99/8/8/1, 48787bff 76465dff a71757cf 54558aff 24354aaf 48546dff 337deeff 7bdcefff ffffffff ffffffff ffffffff ffffffff ffffffff
      snare sounds like: 11 long, 246/2/6/1 240/0/6/4 206/1/6/2 196/0/7/6 234/0/7/7 251/1/7/7, dcffffff 7acfffff c98fffff a89fdfff 9ccddfff 3cefefff 1ccfffff 5ecfdfff 69ebcfff 28baefff 2afaffff 459bcfff 3bdfffff
      voice sounds like: 0 7 10 11 12 13 14 14 15 15 15 15 15 15, air 4"
    `);
  });

  it("still open when everything in them was changed by hand", () => {
    const code = "1FdBho9Fq5rnejYIH18qxgWh96cKD2Q6WXMyH3evBUJQJTaFm1EKB703OiqilWQVQUAs8Glt0SnRb2f8wXQkSNddErSxy5mXlWSkNJc208gUajM3n0G4ax12Xj82OViZBPXec7zDnUfiIH4VxbiRpHBEyrY4xfVPg6qpRmkaut7ykjpsB2rUvO0JRU22UGXCeldvYBnjrG1tPu3rPcimj6AETfgY9TuDb7UI8vo8GL7kWcRm55aogErwTo7VUSuTFdETa3jxlLIJKZweAuwDtM0tUNDZlOUB4ScmVjJ8DXFiTwjNX1ZEr33s38G2uiy1uegFAv7rQScRyifuniiJXq4BDFgzHuo9vRwxa3Akajdeahe0FlJvwakqzuPEB1BYf3lcEaAsLv7SXMPqwXOWBsAKks1BtJ79SKYD1bDMpR9TcDxbmS12vhmnclNJLu7EsQNU1RFUfhslwjQ5tMC06FbIGHR7aleYn8Rh7LPvqUdulzbE9t9UeY9xiNyseKU5TNJeHLkiN2fdz8CEDa0H2kDlhgPOYHXx5kioVwYMkme";
    expect(describeParcel(readLink(code)!)).toMatchInlineSnapshot(`
      "trap, 143 bpm, 2 bars, key 6 minor, swing 0, only my sounds
      names: kick door, snare snap, extra1 mug, extra2 grandma’s 🥁, voice hum
      kick: 0* 7* 10* 16* 23* 26*
      hat: 0 1 2 3 4 5 6 7 8 9 10 11 12 13 14 14.5 15 15.5 16 17 18 19 20 21 22 23 24 24.5 25 25.5 26 27 28 29 29.5 30 30.5 31 31.5
      extra1: 6* 22*
      openhat: 6.5*
      snare: 12* 20* 28*
      extra2: 13.33*
      tune: 0+1:56 2+1:61 4+2:64 6+1:68 7.5+2.5:71 10+1:68 12+1:61 14+5:66 19+2:62 24+1:69 26+2:74 28+2:69 30+2:64
      bass: 1+3:38 7+3:30 10+6:42 16+7:38 23+3:38 26+6:50
      chords: 0 F#m, 16 D
      mix: chords off -7, hat kit 0, kick mine 3, bass kit 0, extra1 mine 0, extra2 mine 0
      played: 0.2 kick, 0.93 snare, 1.51 kick, 2.05 kick, 2.43 snare, 3.16 kick, 3.91 snare, 4.45 kick, 5.02 kick, 5.38 snare, 6.24 extra1, 6.69 extra2
      hummed: 0.28-0.39:53 0.61-0.86:58 0.87-1.18:62 1.27-1.49:65 1.68-2.03:70 2.1-2.33:66 2.43-2.64:59 2.79-3.75:63 3.76-4.13:61 4.62-4.78:67 4.96-5.32:72 5.39-5.67:67 5.71-6.04:62
      kick sounds like: 14 long, 104/6/4/2 122/5/4/6 72/10/8/4 108/9/8/1 111/10/9/6 99/8/8/1, 48787bff 76465dff a71757cf 54558aff 24354aaf 48546dff 337deeff 7bdcefff ffffffff ffffffff ffffffff ffffffff ffffffff
      snare sounds like: 11 long, 246/2/6/1 240/0/6/4 206/1/6/2 196/0/7/6 234/0/7/7 251/1/7/7, dcffffff 7acfffff c98fffff a89fdfff 9ccddfff 3cefefff 1ccfffff 5ecfdfff 69ebcfff 28baefff 2afaffff 459bcfff 3bdfffff
      extra1 sounds like: 14 long, 150/11/3/2 1/9/8/2 36/10/8/3 24/10/8/6 172/3/6/6 56/9/9/1, 9274359f 139746af b53667cf 346688df 466889ef 6788ceff 3269558f 768a79ef 8b8bffff cacddeff dbcdffff ccdeffff fdffffff
      extra2 sounds like: 14 long, 90/7/3/2 0/10/7/2 36/10/7/3 24/10/7/6 114/4/5/7 56/9/8/1, 5064249f 1286359f 342556cf 321577cf 767778df 177799ef 86799aff 8799bbff 88aabcff 8aacdeff aacdefff bbdeffff ddefffff
      voice sounds like: 0 7 10 11 12 13 14 14 15 15 15 15 15 15, air 4"
    `);
  });
});

describe("a beat inside a link", () => {
  it("comes back the same in every style", () => {
    for (const style of STYLE_ORDER) {
      const b = setStyle(beat, style);
      const code = send(b);
      expect(code).toMatch(/^1[0-9A-Za-z]+$/);
      expect(code.length).toBeLessThan(420);
      expectSame(readLink(code), b);
    }
  });

  it("rebuilds the other three styles around it", () => {
    const got = readLink(send(beat))!;
    for (const style of STYLE_ORDER) expect(drumsOf(got.beat.songs[style])).toEqual(drumsOf(beat.songs[style]));
  });

  it("brings every change along", () => {
    let b = setStyle(beat, "trap");
    b = setTempo(setKey(b, { tonic: 6, mode: "major" }), 143);
    b = setChord(b, 1, 5);
    b = addHit(removeHits(b, "snare", songOf(b).drums.find((d) => d.kind === "snare")!.step), "openhat", 6.5);
    b = putNote(b, "melody", { step: 7.5, length: 2.5, midi: 71 }).beat;
    b = putNote(removeNote(b, "bass", 0), "bass", { step: 1, length: 3, midi: 38 }).beat;
    b = setMix(setMix(b, "chords", { level: -7, on: false }), "kick", { source: "mine", level: 3 });
    b = setName(setName(b, "kick", "grandma’s door"), "snare", "🥁 Fingerschnippen");
    b = setJustMine(b, true);
    expectSame(readLink(send(b)), b);
  });

  it("plays sounds that were recorded later one by one, after the rest", () => {
    const { beat: b, kind } = addSound(beat, [{ step: 6, velocity: 0.8 }, { step: 22, velocity: 0.8 }], "mug");
    const tap = playTap({ length: 12, tones: [{ pitch: 180, ring: 9, soft: 3, phase: 0 }], hiss: Array.from({ length: 13 }, () => Array(8).fill(9)) });
    JOBS.setTap(kind, tap);
    const got = readLink(send(b, { ...rec, taps: { [kind]: tap } }))!;
    expectSame(got, b);
    expect(got.sketches.sounds.filter((s) => s === kind)).toHaveLength(1);
    const pop = got.sketches.sounds.indexOf(kind);
    expect(got.heard.hits[pop].time).toBeGreaterThan(got.heard.notes.at(-1)!.end);
    // It lands on the first place it is played.
    expect(songOf(got.beat).drums.find((d) => d.kind === kind)!.from).toBe(pop);
    JOBS.open(rec.take.samples, rec.take.rate, rec.heard);
  });

  it("plays the taps first when the tune was hummed again", () => {
    const again: Analysis = { ...analysis, melody: analysis.melody.slice(0, 6).map((n) => ({ ...n, midi: n.midi + 1 })) };
    const b = setHum(beat, again);
    const got = readLink(send(b, { ...rec, voice: { take: rec.take, heard: rec.heard } }))!;
    expectSame(got, b);
    expect(got.sketches.sounds).toEqual(["kick", "snare"]);
    expect(got.heard.hits.at(-1)!.time).toBeLessThan(got.heard.notes[0].start);
  });

  it("can be passed on without wearing out", () => {
    const code = send(beat);
    let { beat: b, heard, sketches } = readLink(code)!;
    for (let person = 0; person < 3; person++) {
      const { samples, rate, voice } = JOBS.unpack(heard, sketches);
      expect(voice).toBe(true);
      const next = send(b, { take: { samples, rate }, heard, taps: {}, sketches });
      expect(next).toBe(code);
      ({ beat: b, heard, sketches } = readLink(next)!);
    }
    JOBS.open(rec.take.samples, rec.take.rate, rec.heard);
  });

  it("makes a clip where every sound is heard in the recording", () => {
    const { beat: b, heard, sketches } = readLink(send(beat))!;
    const story = tellStory(b, has, { take: rec.take, heard, taps: {}, sketches });
    expect(story.words.map((w) => w.text)).toEqual(["knock", "snap", "hum"]);
    for (const w of story.words) expect(w.beats[0]).toBeLessThan(story.snapAt);
    // One recording before the snap, and nothing played twice.
    expect(story.cues.filter((c) => c.at < story.snapAt)).toHaveLength(1);
  });

  it("is refused when it is damaged or from another time", () => {
    const code = send(beat);
    for (const bad of ["", "1", "about", code.slice(0, -1), code.slice(1), `2${code.slice(1)}`, code.replace(code[40], code[40] === "a" ? "b" : "a")]) expect(readLink(bad)).toBeNull();
  });
});
