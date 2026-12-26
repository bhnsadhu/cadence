import { isExtra, lengthOf, rowsOf, songOf, type Beat } from "../engine/beat";
import { swung } from "../audio/plan";
import type { DrumHit, DrumKind } from "../engine/types";

/** Ticks in one 16th note. */
const STEP = 120;
/** Where General MIDI keeps its drums. Sounds the user added go to the percussion next to them. */
const DRUM: Record<string, number> = { kick: 36, snare: 38, hat: 42, openhat: 46 };
const EXTRAS = [39, 37, 75, 76, 56, 54, 70, 69];

interface Event {
  tick: number;
  bytes: number[];
}

/** The beat as a MIDI file, once round, with a track for each part. */
export function writeMidi(beat: Beat): Blob {
  const song = songOf(beat);
  const total = lengthOf(song);
  const tick = (step: number) => Math.round(swung(Math.min(total, step), song.swing) * STEP);
  const note = (channel: number, midi: number, from: number, to: number, velocity: number): Event[] => [
    { tick: tick(from), bytes: [0x90 | channel, midi, Math.max(1, Math.min(127, Math.round(velocity * 118)))] },
    { tick: Math.max(tick(from) + 10, tick(to) - 2), bytes: [0x80 | channel, midi, 0] },
  ];
  const held = (channel: number, notes: { step: number; length: number; midi: number; velocity: number }[]) => notes.flatMap((n) => note(channel, n.midi, n.step, n.step + n.length, n.velocity));

  const major = song.key.mode === "major" ? song.key.tonic : (song.key.tonic + 3) % 12;
  // How many sharps the key has, or flats when below zero.
  const fifths = ((major * 7 + 5) % 12) - 5;
  const micros = Math.round(60_000_000 / song.bpm);
  const setup: Event[] = [
    { tick: 0, bytes: [0xff, 0x51, 3, (micros >> 16) & 255, (micros >> 8) & 255, micros & 255] },
    { tick: 0, bytes: [0xff, 0x58, 4, 4, 2, 24, 8] },
    { tick: 0, bytes: [0xff, 0x59, 2, fifths & 255, song.key.mode === "minor" ? 1 : 0] },
  ];
  const extras = rowsOf(beat).filter(isExtra);
  const keyOf = (kind: DrumKind) => DRUM[kind] ?? EXTRAS[Math.max(0, extras.indexOf(kind as `extra${number}`)) % EXTRAS.length];
  /** When the same drum is hit again. A stroke of a roll has to be let go before that. */
  const nextOf = (d: DrumHit) => song.drums.find((o) => o.step > d.step && keyOf(o.kind) === keyOf(d.kind))?.step ?? total;

  const end = total * STEP;
  const tracks = [
    track("Cadence", setup, end),
    track(beat.names.voice ?? "Melody", [program(0, 53), ...held(0, song.melody)], end),
    track("Chords", [program(1, 4), ...song.chords.flatMap((c) => held(1, c.midis.map((midi) => ({ ...c, midi }))))], end),
    track("Bass", [program(2, 38), ...held(2, song.bass)], end),
    track("Drums", song.drums.flatMap((d) => note(9, keyOf(d.kind), d.step, Math.min(d.step + 0.5, nextOf(d)), d.velocity)), end),
  ];
  return new Blob([Uint8Array.from([...text("MThd"), 0, 0, 0, 6, 0, 1, 0, tracks.length, (STEP * 4) >> 8, (STEP * 4) & 255]), ...tracks], { type: "audio/midi" });
}

const text = (s: string) => [...new TextEncoder().encode(s)];
const program = (channel: number, sound: number): Event => ({ tick: 0, bytes: [0xc0 | channel, sound] });

function track(name: string, events: Event[], end: number): Uint8Array<ArrayBuffer> {
  const title = text(name);
  const all: Event[] = [{ tick: 0, bytes: [0xff, 0x03, ...length(title.length), ...title] }, ...events];
  // Notes end before others start on the same tick.
  const order = all.map((e, i) => ({ ...e, i, off: (e.bytes[0] & 0xf0) === 0x80 ? 0 : 1 })).sort((a, b) => a.tick - b.tick || a.off - b.off || a.i - b.i);
  const body: number[] = [];
  let at = 0;
  for (const e of [...order, { tick: Math.max(end, order.at(-1)!.tick), bytes: [0xff, 0x2f, 0] }]) {
    body.push(...length(e.tick - at), ...e.bytes);
    at = e.tick;
  }
  return Uint8Array.from([...text("MTrk"), (body.length >>> 24) & 255, (body.length >> 16) & 255, (body.length >> 8) & 255, body.length & 255, ...body]);
}

/** A number in groups of seven bits, as many as it needs. */
function length(v: number): number[] {
  const out = [v & 127];
  while ((v >>= 7)) out.unshift((v & 127) | 128);
  return out;
}
