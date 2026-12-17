import * as Tone from "tone";
import type { Beat } from "../app/beat";
import { trimmed, type PantrySound } from "../app/pantry";
import type { DrumKind } from "../engine/types";
import type { KitSamples, SampleVoice } from "./kit";

const bufferCache = new WeakMap<Float32Array, Map<string, AudioBuffer>>();

/** The playing part of a Pantry sound as an AudioBuffer, peak-normalized, with tiny fades. */
export function bufferOf(s: PantrySound): AudioBuffer {
  let byTrim = bufferCache.get(s.samples);
  if (!byTrim) {
    byTrim = new Map();
    bufferCache.set(s.samples, byTrim);
  }
  const key = `${s.trim.start}:${s.trim.end}`;
  const hit = byTrim.get(key);
  if (hit) return hit;

  const x = trimmed(s);
  const data = new Float32Array(Math.max(1, x.length));
  let peak = 0;
  for (let i = 0; i < x.length; i++) peak = Math.max(peak, Math.abs(x[i]));
  const g = peak > 0 ? 0.9 / peak : 1;
  const fadeIn = Math.min(x.length, Math.round(s.sampleRate * 0.002));
  const fadeOut = Math.min(x.length, Math.round(s.sampleRate * 0.015));
  for (let i = 0; i < x.length; i++) {
    let e = 1;
    if (i < fadeIn) e = i / fadeIn;
    if (i >= x.length - fadeOut) e = Math.min(e, (x.length - i) / fadeOut);
    data[i] = x[i] * g * e;
  }
  const buffer = new AudioBuffer({ length: data.length, numberOfChannels: 1, sampleRate: s.sampleRate });
  buffer.copyToChannel(data, 0);
  byTrim.set(key, buffer);
  return buffer;
}

export function voiceOf(s: PantrySound, asInstrument: boolean): SampleVoice {
  return {
    buffer: bufferOf(s),
    rootMidi: asInstrument ? (s.profile.rootMidi ?? 60) : 60,
    pitch: s.pitch,
    room: s.room,
  };
}

/** The Pantry sounds a beat uses, in the shape the kit takes. */
export function samplesFor(beat: Beat, sounds: PantrySound[]): KitSamples {
  const byId = new Map(sounds.map((s) => [s.id, s]));
  const drums: KitSamples["drums"] = {};
  for (const [kind, id] of Object.entries(beat.drumSounds) as [DrumKind, string][]) {
    const s = byId.get(id);
    if (s) drums[kind] = voiceOf(s, false);
  }
  const m = beat.melodySound ? byId.get(beat.melodySound) : undefined;
  return { drums, melody: m ? voiceOf(m, true) : null };
}

let previewer: { sampler: Tone.Sampler; send: Tone.Gain; reverb: Tone.Reverb; key: string } | null = null;

/** Plays a Pantry sound once, at its own pitch or as `midi` when played as an instrument. */
export async function audition(s: PantrySound, midi?: number): Promise<void> {
  await Tone.start();
  const asInstrument = midi !== undefined;
  const v = voiceOf(s, asInstrument);
  const key = `${s.id}:${s.trim.start}:${s.trim.end}:${v.rootMidi}:${s.room}`;
  if (!previewer || previewer.key !== key) {
    previewer?.sampler.dispose();
    previewer?.send.dispose();
    previewer?.reverb.dispose();
    const reverb = new Tone.Reverb({ decay: 2.2, wet: 1 }).toDestination();
    const send = new Tone.Gain(v.room * 0.6).connect(reverb);
    const sampler = new Tone.Sampler({ urls: { [v.rootMidi]: v.buffer }, release: 0.08 }).toDestination();
    sampler.connect(send);
    sampler.volume.value = -4;
    previewer = { sampler, send, reverb, key };
    await reverb.ready;
  }
  const note = (midi ?? v.rootMidi) + v.pitch;
  const freq = Tone.Frequency(note, "midi").toFrequency();
  if (asInstrument) previewer.sampler.triggerAttackRelease(freq, 0.6);
  else previewer.sampler.triggerAttack(freq);
}
