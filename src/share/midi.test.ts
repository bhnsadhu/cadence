import { describe, expect, it } from "vitest";
import { swung } from "../audio/plan";
import { addHit, addSound, newBeat, setKey, setTempo, songOf, type Beat } from "../engine/beat";
import { EXAMPLE } from "../engine/fixtures/example";
import { STYLE_ORDER } from "../engine/styles";
import { writeMidi } from "./midi";

interface Track {
  name: string;
  end: number;
  notes: { channel: number; midi: number; from: number; to: number; loud: number }[];
  meta: Map<number, number[]>;
}

/** Reads a MIDI file the way a music app does, and refuses anything that isn't right. */
async function read(blob: Blob): Promise<{ tpq: number; tracks: Track[] }> {
  const d = new Uint8Array(await blob.arrayBuffer());
  const ascii = (at: number, n: number) => String.fromCharCode(...d.subarray(at, at + n));
  const u32 = (at: number) => ((d[at] << 24) | (d[at + 1] << 16) | (d[at + 2] << 8) | d[at + 3]) >>> 0;
  expect(ascii(0, 4)).toBe("MThd");
  expect([...d.subarray(4, 10)]).toEqual([0, 0, 0, 6, 0, 1]);
  const tracks: Track[] = [];
  let at = 14;
  for (let t = 0; t < d[11]; t++) {
    expect(ascii(at, 4)).toBe("MTrk");
    const stop = at + 8 + u32(at + 4);
    at += 8;
    const track: Track = { name: "", end: 0, notes: [], meta: new Map() };
    const held = new Map<string, Track["notes"][number]>();
    const number = () => {
      let v = 0;
      do v = (v << 7) | (d[at] & 127);
      while (d[at++] & 128);
      return v;
    };
    let tick = 0;
    let done = false;
    while (at < stop) {
      expect(done).toBe(false);
      tick += number();
      const status = d[at++];
      if (status === 0xff) {
        const type = d[at++];
        const n = number();
        const body = d.subarray(at, (at += n));
        if (type === 3) track.name = new TextDecoder().decode(body);
        else if (type === 0x2f) done = true;
        else track.meta.set(type, [...body]);
      } else if (status >> 4 === 0xc) at++;
      else {
        const channel = status & 15;
        const midi = d[at++];
        const loud = d[at++];
        const id = `${channel}:${midi}`;
        if (status >> 4 === 9 && loud > 0) {
          // A note that is still held can't start again.
          expect(held.has(id)).toBe(false);
          held.set(id, { channel, midi, from: tick, to: -1, loud });
        } else {
          const note = held.get(id);
          expect(note).toBeDefined();
          held.delete(id);
          track.notes.push({ ...note!, to: tick });
        }
      }
    }
    expect(at).toBe(stop);
    expect(done).toBe(true);
    expect(held.size).toBe(0);
    track.end = tick;
    track.notes.sort((a, b) => a.from - b.from || a.midi - b.midi);
    tracks.push(track);
  }
  expect(at).toBe(d.length);
  return { tpq: (d[12] << 8) | d[13], tracks };
}

const start = (style: Beat["style"] = "lofi") => newBeat(EXAMPLE, ["kick", "snare", "voice"], style, { kick: "knock", snare: "snap", voice: "hum" });

describe("a beat as MIDI", () => {
  it("has every note where it is heard, in every style, and ends with the loop", async () => {
    for (const style of STYLE_ORDER) {
      const song = songOf(start(style));
      const { tpq, tracks } = await read(writeMidi(start(style)));
      const at = (step: number) => Math.round(swung(step, song.swing) * (tpq / 4));
      expect(tracks.map((t) => t.name)).toEqual(["Cadence", "hum", "Chords", "Bass", "Drums"]);
      for (const t of tracks) expect(t.end).toBe(song.bars * 4 * tpq);
      const [, tune, chords, bass, drums] = tracks;
      expect(tune.notes.map((n) => [n.from, n.midi])).toEqual(song.melody.map((n) => [at(n.step), n.midi]));
      expect(bass.notes.map((n) => [n.from, n.midi])).toEqual(song.bass.map((n) => [at(n.step), n.midi]));
      expect(chords.notes.length).toBe(song.chords.reduce((s, c) => s + c.midis.length, 0));
      expect(drums.notes.length).toBe(song.drums.length);
      expect(new Set(drums.notes.map((n) => n.channel))).toEqual(new Set([9]));
    }
  });

  it("carries the tempo, and the key the way it is written", async () => {
    const setup = async (b: Beat) => (await read(writeMidi(b))).tracks[0].meta;
    const micros = (await setup(setTempo(start(), 120))).get(0x51)!;
    expect((micros[0] << 16) | (micros[1] << 8) | micros[2]).toBe(500_000);
    // Sharps count up, flats count down. A minor has none, like C major.
    const signs = [[9, "minor", 0], [4, "minor", 1], [5, "major", -1], [10, "major", -2], [11, "major", 5]] as const;
    for (const [tonic, mode, sharps] of signs) {
      const [fifths, minor] = (await setup(setKey(start(), { tonic, mode }))).get(0x59)!;
      expect([(fifths << 24) >> 24, minor]).toEqual([sharps, mode === "minor" ? 1 : 0]);
    }
  });

  it("keeps fast rolls, added sounds and any name whole", async () => {
    // Strokes this close would overlap if each were held for as long as the others.
    let b = [6, 6.25, 6.5, 6.75].reduce((x, step) => addHit(x, "snare", step), start("trap"));
    b = addSound(b, [{ step: 1, velocity: 0.8 }], "mug").beat;
    b = addSound(b, [{ step: 1, velocity: 0.8 }], "keys").beat;
    b = { ...b, names: { ...b.names, voice: "Großmutters 🎤" } };
    const { tracks } = await read(writeMidi(b));
    expect(tracks[1].name).toBe("Großmutters 🎤");
    const drums = tracks[4].notes;
    expect(drums.filter((n) => n.midi === 38 && n.from >= 720 && n.from < 840)).toHaveLength(4);
    expect(new Set(drums.filter((n) => n.from === 120).map((n) => n.midi)).size).toBeGreaterThanOrEqual(2);
  });
});
