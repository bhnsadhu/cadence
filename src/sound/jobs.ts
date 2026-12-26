import { analyze } from "../engine/analyze";
import type { SoundId } from "../engine/beat";
import type { Analysis, Heard, StyleId } from "../engine/types";
import { cutHit, cutSounds } from "./cut";
import { dress, type Wear } from "./dress";
import { playNotes, type Part } from "./instruments";
import { toRate } from "./resample";
import { dust, room } from "./room";
import { perform, playTap, sketchTap, sketchVoice, type Sketches, type TapSketch, type VoiceSketch } from "./sketch";
import { pluck, pluckTune } from "./string";
import { RATE, type Sound } from "./synth";
import { listen, shine, sing, singLow, type Singer, type SungNote } from "./voice";

/** What was found in a recording besides the notes: sounds to play the beat with. */
export interface Found {
  /** How bright each kind of tap sounds, in Hz. Lists every kind there is. */
  taps: Partial<Record<SoundId, number>>;
  /** True when there is a hum good enough to sing with. */
  voice: boolean;
}

/** What the user made the beat out of. Everything of theirs is played from here. */
let singer: Singer | null = null;
const taps = new Map<SoundId, Float32Array>();
/** Sketches of these sounds, drawn once. A beat that came in a link keeps the ones it came with, so passing it on doesn't wear it out. */
const tapSketches = new WeakMap<Float32Array, TapSketch>();
const voiceSketches = new WeakMap<Singer, VoiceSketch>();
function once<K extends object, V>(kept: WeakMap<K, V>, key: K, make: (key: K) => V): V {
  const v = kept.get(key) ?? make(key);
  kept.set(key, v);
  return v;
}

/** Nothing tapped: the start of a hummed note can still set a drum ringing. */
function breathe(take: Float32Array, heard: Heard) {
  const first = heard.notes.find((n) => n.end - n.start > 0.12);
  if (!singer || !first) return;
  const at = Math.round(first.start * RATE);
  taps.set("voice", take.slice(at, at + Math.round(0.12 * RATE)).map((v, i) => v * Math.min(1, i / 60) * Math.exp(-i / (0.03 * RATE))));
}

/** Without a hum, the lowest tap there is plays the notes, on strings. */
const anyTap = () => taps.get("kick") ?? taps.get("snare") ?? taps.get("hat") ?? new Float32Array(64);

/** Everything slow. Runs in a worker, so the picture never stutters while it computes. */
export const JOBS = {
  analyze: (samples: Float32Array, rate: number): Analysis => analyze(samples, rate),

  /** Makes a recording the one the other jobs sing and cut from. */
  open(samples: Float32Array, rate: number, heard: Heard): Found {
    const take = toRate(samples, rate);
    singer = listen(take, heard);
    taps.clear();
    const cut = cutSounds(take, heard);
    for (const kind of ["kick", "snare", "hat"] as const) if (cut[kind]) taps.set(kind, cut[kind].samples);
    breathe(take, heard);
    return { taps: Object.fromEntries(Object.entries(cut).flatMap(([k, x]) => (x ? [[k, x.brightness]] : []))), voice: singer !== null };
  },

  /** Does the same for a beat that came in a link: performs the recording from its sketches first. */
  unpack(heard: Heard, from: Sketches): { samples: Float32Array; rate: number; voice: boolean } {
    taps.clear();
    for (const [id, s] of Object.entries(from.taps)) {
      const x = playTap(s!);
      tapSketches.set(x, s!);
      taps.set(id as SoundId, x);
    }
    const take = perform(heard, from, taps);
    singer = from.voice && listen(take, heard);
    if (singer && from.voice) voiceSketches.set(singer, from.voice);
    breathe(take, heard);
    // A copy, because what is handed out is gone from here.
    return { samples: take.slice(), rate: RATE, voice: singer !== null };
  },

  close() {
    singer = null;
    taps.clear();
  },

  /** Adds or replaces one of the user's sounds. */
  setTap(id: SoundId, samples: Float32Array) {
    taps.set(id, samples);
  },

  /** Listens to a new hum. From now on that is the voice that sings. */
  setVoice(samples: Float32Array, rate: number, heard: Heard): boolean {
    singer = listen(toRate(samples, rate), heard);
    return singer !== null;
  },

  /** The best tap in a recording that was made just for its sound. */
  best(samples: Float32Array, rate: number, heard: Heard): { samples: Float32Array; brightness: number } | null {
    if (heard.hits.length === 0) return null;
    const take = toRate(samples, rate);
    const loudest = heard.hits.reduce((best, h, i) => (h.velocity > heard.hits[best].velocity ? i : best), 0);
    const { samples: cut, brightness } = cutHit(take, heard, loudest);
    return { samples: cut, brightness };
  },

  /** One of the user's taps, dressed for the part it plays. */
  tap(id: SoundId, as: Wear): Sound {
    const mono = dress(taps.get(id) ?? new Float32Array(64), as);
    return { left: mono, right: mono };
  },

  notes: (style: StyleId, part: Part, midis: number[], seconds: number): Sound => playNotes(style, part, midis, seconds),

  /** The tune in the user's own voice, in the octave they hummed it. */
  sung(notes: SungNote[], seconds: number): Sound {
    const from = singer?.shift ?? 0;
    const mono = singer ? shine(sing(singer, notes.map((n) => ({ ...n, midi: n.midi - from })), seconds)) : pluckTune(anyTap(), notes, seconds);
    return { left: mono, right: mono };
  },

  /** A chord sung by copies of the user, spread across the room. */
  choir(midis: number[], seconds: number): Sound {
    const n = Math.ceil((seconds + 0.35) * RATE);
    const out = { left: new Float32Array(n), right: new Float32Array(n) };
    midis.forEach((midi, i) => {
      const side = midis.length > 1 ? (i / (midis.length - 1)) * 1.2 - 0.6 : 0;
      const one = singer
        ? shine(sing(singer, [{ start: 0, seconds, midi, velocity: 0.8 }], seconds + 0.35, { attack: 0.09, release: 0.3, seed: i + 1 }))
        : pluck(anyTap(), midi, seconds + 0.35, 0.6);
      // Strings are strummed, voices come in together.
      const from = singer ? 0 : Math.round(i * 0.011 * RATE);
      const g = 0.9 / Math.sqrt(midis.length);
      for (let k = 0; k < one.length && from + k < n; k++) {
        out.left[from + k] += one[k] * g * (1 - side);
        out.right[from + k] += one[k] * g * (1 + side);
      }
    });
    return out;
  },

  low(midi: number, seconds: number): Sound {
    const mono = singer ? singLow(singer, midi, seconds) : pluck(anyTap(), midi, seconds + 0.08, 0.35);
    return { left: mono, right: mono };
  },

  /** All the sounds the beat is made out of, small enough to send. */
  sketch(): Pick<Sketches, "taps" | "voice"> {
    const own = [...taps].filter(([id]) => id !== "voice").map(([id, x]) => [id, once(tapSketches, x, sketchTap)] as const);
    return { taps: Object.fromEntries(own), voice: singer && once(voiceSketches, singer, sketchVoice) };
  },

  room: (seconds: number, bright: number): Sound => room(seconds, bright),
  dust: (seconds: number): Sound => dust(seconds),
};

export type Jobs = typeof JOBS;
