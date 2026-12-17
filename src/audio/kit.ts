import * as Tone from "tone";
import type { DrumKind, Layer, StyleId } from "../engine/types";

/** The instruments and effects for one style, wired to the current Tone context. */
export interface Kit {
  drum(kind: DrumKind, time: number, velocity: number): void;
  bass(midi: number, duration: number, time: number, velocity: number): void;
  chord(midis: number[], duration: number, time: number, velocity: number): void;
  lead(midi: number, duration: number, time: number, velocity: number): void;
  channels: Record<Layer, Tone.Channel>;
  ready: Promise<void>;
  dispose(): void;
}

/** A recorded Pantry sound, ready to play through a sampler. */
export interface SampleVoice {
  buffer: AudioBuffer;
  /** Midi note the recording sounds at. 60 for unpitched hits. */
  rootMidi: number;
  /** Semitones to shift every note by. */
  pitch: number;
  /** Reverb send, 0..1. */
  room: number;
}

/** Pantry sounds that replace parts of the recipe kit. */
export interface KitSamples {
  drums: Partial<Record<DrumKind, SampleVoice>>;
  melody: SampleVoice | null;
}

export const NO_SAMPLES: KitSamples = { drums: {}, melody: null };

const hz = (midi: number) => Tone.Frequency(midi, "midi").toFrequency();

export function createKit(style: StyleId, samples: KitSamples = NO_SAMPLES): Kit {
  const nodes: { dispose(): unknown }[] = [];
  const keep = <T extends { dispose(): unknown }>(n: T): T => {
    nodes.push(n);
    return n;
  };

  // Mix layout: layer channels -> drum bus / music bus -> style color -> glue -> out.
  // Last line of defense: linear up to 0.8, then rounds peaks off below full scale.
  const safety = keep(
    new Tone.WaveShaper((x) => {
      const a = Math.abs(x);
      const y = a <= 0.8 ? a : 0.8 + 0.18 * Math.tanh((a - 0.8) / 0.18);
      return Math.sign(x) * y;
    }, 4096),
  ).toDestination();
  safety.oversample = "2x";
  const limiter = keep(new Tone.Limiter(-2)).connect(safety);
  // Per-style level trim so every style comes out about as loud.
  const trimDb: Record<StyleId, number> = { lofi: 0, trap: -1, house: 5, boombap: -3 };
  const trim = keep(new Tone.Volume(trimDb[style])).connect(limiter);
  const glue = keep(new Tone.Compressor({ threshold: -16, ratio: 3, attack: 0.01, release: 0.2 })).connect(trim);
  const color = keep(new Tone.Filter({ type: "lowpass", frequency: 18000, rolloff: -12 })).connect(glue);
  const reverb = keep(new Tone.Reverb({ decay: 2.2, preDelay: 0.01, wet: 1 }));
  const reverbSend = keep(new Tone.Gain(0)).connect(reverb);
  reverb.connect(color);
  const musicBus = keep(new Tone.Gain(1)).connect(color);
  const drumBus = keep(new Tone.Gain(1)).connect(color);
  musicBus.connect(reverbSend);

  const channels: Record<Layer, Tone.Channel> = {
    drums: keep(new Tone.Channel({ volume: 0 })).connect(drumBus),
    bass: keep(new Tone.Channel({ volume: 0 })).connect(musicBus),
    chords: keep(new Tone.Channel({ volume: -4 })).connect(musicBus),
    melody: keep(new Tone.Channel({ volume: -2 })).connect(musicBus),
  };

  // Drums shared by every style, tuned per style below.
  const kick = keep(new Tone.MembraneSynth({ pitchDecay: 0.04, octaves: 6, envelope: { attack: 0.001, decay: 0.35, sustain: 0, release: 0.05 } }));
  const snareNoise = keep(new Tone.NoiseSynth({ noise: { type: "pink" }, envelope: { attack: 0.001, decay: 0.16, sustain: 0 } }));
  const snareBody = keep(new Tone.MembraneSynth({ pitchDecay: 0.01, octaves: 2, envelope: { attack: 0.001, decay: 0.09, sustain: 0 } }));
  const snareFilter = keep(new Tone.Filter({ type: "bandpass", frequency: 1800, Q: 0.7 }));
  const hat = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.045, sustain: 0 } }));
  const openHat = keep(new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.002, decay: 0.28, sustain: 0 } }));
  const hatFilter = keep(new Tone.Filter({ type: "highpass", frequency: 7500 }));
  const drumVerb = keep(new Tone.Gain(0)).connect(reverb);

  kick.connect(channels.drums);
  snareNoise.chain(snareFilter, channels.drums);
  snareFilter.connect(drumVerb);
  snareBody.connect(channels.drums);
  hat.chain(hatFilter, channels.drums);
  openHat.connect(hatFilter);
  kick.volume.value = 0;
  snareNoise.volume.value = -4;
  snareBody.volume.value = -12;
  hat.volume.value = -14;
  openHat.volume.value = -18;

  let kickNote = "C1";
  let bassSynth: Tone.MonoSynth | Tone.MembraneSynth;
  let chordSynth: Tone.PolySynth;
  let leadSynth: Tone.MonoSynth | Tone.FMSynth | Tone.Synth;
  let duckOnKick = false;

  switch (style) {
    case "lofi": {
      color.frequency.value = 3600;
      reverbSend.gain.value = 0.25;
      kickNote = "D1";
      kick.envelope.decay = 0.3;
      snareNoise.envelope.decay = 0.2;
      snareFilter.frequency.value = 1500;
      hatFilter.frequency.value = 6000;
      hat.volume.value = -18;
      // Tape wobble on the music, the signature lofi warble.
      const wobble = keep(new Tone.Vibrato({ frequency: 0.6, depth: 0.08, wet: 1 }));
      musicBus.disconnect();
      musicBus.chain(wobble, color);
      wobble.connect(reverbSend);
      bassSynth = keep(new Tone.MonoSynth({
        oscillator: { type: "triangle" },
        envelope: { attack: 0.01, decay: 0.4, sustain: 0.5, release: 0.3 },
        filter: { Q: 1, type: "lowpass" },
        filterEnvelope: { attack: 0.01, decay: 0.3, sustain: 0.4, release: 0.3, baseFrequency: 180, octaves: 1.5 },
      }));
      bassSynth.connect(channels.bass).volume.value = -4;
      chordSynth = keep(new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 1,
        modulationIndex: 2.2,
        oscillator: { type: "sine" },
        modulation: { type: "sine" },
        envelope: { attack: 0.004, decay: 1.6, sustain: 0.25, release: 1.2 },
        modulationEnvelope: { attack: 0.002, decay: 0.5, sustain: 0.1, release: 0.6 },
      }));
      chordSynth.connect(channels.chords).volume.value = -10;
      leadSynth = keep(new Tone.FMSynth({
        harmonicity: 2,
        modulationIndex: 1.5,
        envelope: { attack: 0.01, decay: 0.8, sustain: 0.35, release: 0.6 },
        modulationEnvelope: { attack: 0.005, decay: 0.3, sustain: 0.2, release: 0.4 },
      }));
      leadSynth.connect(channels.melody).volume.value = -8;
      // Vinyl hiss under everything.
      const hiss = keep(new Tone.Noise({ type: "pink", volume: -44 }));
      const hissFilter = keep(new Tone.Filter({ type: "bandpass", frequency: 3000, Q: 0.5 }));
      hiss.chain(hissFilter, trim);
      // Follows the transport: plays while the beat plays, stops when it stops.
      hiss.sync().start(0);
      break;
    }
    case "trap": {
      reverbSend.gain.value = 0.3;
      drumVerb.gain.value = 0.25;
      kickNote = "C2";
      kick.pitchDecay = 0.02;
      kick.envelope.decay = 0.18;
      kick.volume.value = -3;
      // Clap instead of a snare.
      snareNoise.noise.type = "white";
      snareNoise.envelope.decay = 0.18;
      snareFilter.frequency.value = 1400;
      snareFilter.Q.value = 1.2;
      snareBody.volume.value = -30;
      hatFilter.frequency.value = 8500;
      hat.envelope.decay = 0.03;
      const drive = keep(new Tone.Distortion(0.35));
      bassSynth = keep(new Tone.MembraneSynth({
        pitchDecay: 0.03,
        octaves: 1.2,
        envelope: { attack: 0.002, decay: 1.6, sustain: 0.35, release: 0.4 },
      }));
      bassSynth.chain(drive, channels.bass);
      bassSynth.volume.value = -3;
      chordSynth = keep(new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "fattriangle", count: 3, spread: 18 },
        envelope: { attack: 0.25, decay: 0.6, sustain: 0.6, release: 1.6 },
      }));
      chordSynth.volume.value = -16;
      leadSynth = keep(new Tone.FMSynth({
        harmonicity: 5,
        modulationIndex: 7,
        envelope: { attack: 0.001, decay: 1.1, sustain: 0, release: 0.8 },
        modulationEnvelope: { attack: 0.001, decay: 0.4, sustain: 0, release: 0.4 },
      }));
      leadSynth.volume.value = -10;
      break;
    }
    case "house": {
      reverbSend.gain.value = 0.22;
      drumVerb.gain.value = 0.15;
      kickNote = "C1";
      kick.pitchDecay = 0.03;
      kick.envelope.decay = 0.28;
      snareNoise.noise.type = "white";
      snareNoise.envelope.decay = 0.15;
      snareFilter.frequency.value = 1600;
      snareBody.volume.value = -30;
      hatFilter.frequency.value = 9000;
      hat.volume.value = -16;
      openHat.volume.value = -16;
      duckOnKick = true;
      bassSynth = keep(new Tone.MonoSynth({
        oscillator: { type: "sawtooth" },
        envelope: { attack: 0.005, decay: 0.2, sustain: 0.3, release: 0.1 },
        filter: { Q: 3, type: "lowpass" },
        filterEnvelope: { attack: 0.005, decay: 0.15, sustain: 0.2, release: 0.1, baseFrequency: 140, octaves: 3 },
      }));
      bassSynth.connect(channels.bass).volume.value = -8;
      chordSynth = keep(new Tone.PolySynth(Tone.Synth, {
        oscillator: { type: "fatsawtooth", count: 3, spread: 25 },
        envelope: { attack: 0.004, decay: 0.22, sustain: 0, release: 0.2 },
      }));
      const stabFilter = keep(new Tone.Filter({ type: "lowpass", frequency: 2400, Q: 1 }));
      chordSynth.chain(stabFilter, channels.chords);
      chordSynth.volume.value = -14;
      const echo = keep(new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.25, wet: 0.25 }));
      leadSynth = keep(new Tone.Synth({
        oscillator: { type: "square" },
        envelope: { attack: 0.003, decay: 0.25, sustain: 0.2, release: 0.2 },
      }));
      leadSynth.chain(echo, channels.melody);
      leadSynth.volume.value = -16;
      break;
    }
    case "boombap":
    default: {
      color.frequency.value = 6500;
      reverbSend.gain.value = 0.15;
      drumVerb.gain.value = 0.1;
      kickNote = "C1";
      kick.envelope.decay = 0.42;
      kick.volume.value = 1;
      snareNoise.envelope.decay = 0.22;
      snareFilter.frequency.value = 2000;
      snareBody.volume.value = -8;
      hatFilter.frequency.value = 6500;
      const grit = keep(new Tone.Distortion({ distortion: 0.12, wet: 0.5 }));
      drumBus.disconnect();
      drumBus.chain(grit, color);
      bassSynth = keep(new Tone.MonoSynth({
        oscillator: { type: "sine" },
        envelope: { attack: 0.01, decay: 0.5, sustain: 0.5, release: 0.2 },
        filter: { Q: 0.5, type: "lowpass" },
        filterEnvelope: { attack: 0.01, decay: 0.2, sustain: 0.5, release: 0.2, baseFrequency: 300, octaves: 1 },
      }));
      bassSynth.connect(channels.bass).volume.value = -2;
      chordSynth = keep(new Tone.PolySynth(Tone.FMSynth, {
        harmonicity: 2,
        modulationIndex: 1.4,
        envelope: { attack: 0.003, decay: 1.2, sustain: 0.08, release: 0.8 },
        modulationEnvelope: { attack: 0.002, decay: 0.25, sustain: 0.05, release: 0.3 },
      }));
      chordSynth.connect(channels.chords).volume.value = -10;
      leadSynth = keep(new Tone.FMSynth({
        harmonicity: 2,
        modulationIndex: 1.2,
        envelope: { attack: 0.004, decay: 0.9, sustain: 0.2, release: 0.5 },
      }));
      leadSynth.connect(channels.melody).volume.value = -9;
      break;
    }
  }

  // The user's own sounds, each through a sampler so one recording can play any note.
  const sampler = (v: SampleVoice, out: Tone.ToneAudioNode, volume: number) => {
    const s = keep(new Tone.Sampler({ urls: { [v.rootMidi]: v.buffer }, release: 0.08 }));
    s.volume.value = volume;
    s.connect(out);
    const send = keep(new Tone.Gain(v.room * 0.6)).connect(reverb);
    s.connect(send);
    return s;
  };
  const drumSamplers: Partial<Record<DrumKind, { s: Tone.Sampler; note: number }>> = {};
  for (const [kind, v] of Object.entries(samples.drums) as [DrumKind, SampleVoice][]) {
    drumSamplers[kind] = { s: sampler(v, channels.drums, -2), note: v.rootMidi + v.pitch };
  }
  const melodySampler = samples.melody
    ? { s: sampler(samples.melody, channels.melody, -6), shift: samples.melody.pitch }
    : null;

  let lastKick = -1;
  const duck = (time: number) => {
    if (!duckOnKick) return;
    musicBus.gain.cancelScheduledValues(time);
    musicBus.gain.setValueAtTime(0.35, time);
    musicBus.gain.linearRampToValueAtTime(1, time + 0.2);
  };

  return {
    channels,
    ready: Promise.all([reverb.ready, Tone.loaded()]).then(() => undefined),
    drum(kind, time, velocity) {
      const own = drumSamplers[kind];
      if (own) {
        own.s.triggerAttack(hz(own.note), time, velocity);
        if (kind === "kick") duck(time);
        return;
      }
      switch (kind) {
        case "kick":
          // Mono synths can't take two starts at one instant.
          if (time <= lastKick) return;
          lastKick = time;
          kick.triggerAttackRelease(kickNote, "8n", time, velocity);
          duck(time);
          break;
        case "snare":
          snareNoise.triggerAttackRelease("16n", time, velocity);
          snareBody.triggerAttackRelease("G3", "32n", time, velocity);
          break;
        case "hat":
          hat.triggerAttackRelease("32n", time, velocity);
          break;
        case "openhat":
          openHat.triggerAttackRelease("8n", time, velocity);
          break;
      }
    },
    bass(midi, duration, time, velocity) {
      bassSynth.triggerAttackRelease(hz(midi), duration, time, velocity);
    },
    chord(midis, duration, time, velocity) {
      chordSynth.triggerAttackRelease(midis.map(hz), duration, time, velocity);
    },
    lead(midi, duration, time, velocity) {
      if (melodySampler) melodySampler.s.triggerAttackRelease(hz(midi + melodySampler.shift), duration, time, velocity);
      else leadSynth.triggerAttackRelease(hz(midi), duration, time, velocity);
    },
    dispose() {
      for (const n of nodes.reverse()) n.dispose();
    },
  };
}
