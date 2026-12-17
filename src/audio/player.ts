import * as Tone from "tone";
import type { Layer, Song } from "../engine/types";
import { STEPS_PER_BAR } from "../engine/types";
import { createKit, NO_SAMPLES, type Kit, type KitSamples } from "./kit";
import { encodeWav } from "./wav";

type Transport = ReturnType<typeof Tone.getTransport>;

export type Mutes = Record<Layer, boolean>;

export const NO_MUTES: Mutes = { drums: false, bass: false, chords: false, melody: false };

interface Mounted {
  kit: Kit;
  parts: Tone.Part[];
  dispose(): void;
}

/** Puts every event of the song on the transport as looping parts. */
function mount(song: Song, mutes: Mutes, transport: Transport, samples: KitSamples): Mounted {
  const kit = createKit(song.style, samples);
  for (const layer of Object.keys(mutes) as Layer[]) kit.channels[layer].mute = mutes[layer];

  const ticksPerStep = transport.PPQ / 4;
  const loopTicks = song.bars * STEPS_PER_BAR * ticksPerStep;
  const stepSeconds = () => 60 / transport.bpm.value / 4;

  const part = <T extends { step: number }>(events: T[], play: (time: number, ev: T) => void) => {
    type Ev = { time: string; ev: T };
    const p = new Tone.Part<Ev>(
      (time, value) => play(time, (value as unknown as Ev).ev),
      events.map((ev) => ({ time: `${Math.round(ev.step * ticksPerStep)}i`, ev })),
    );
    p.loop = true;
    p.loopEnd = `${loopTicks}i`;
    p.start(0);
    return p;
  };

  const parts = [
    part(song.drums, (t, e) => kit.drum(e.kind, t, e.velocity)),
    part(song.bass, (t, e) => kit.bass(e.midi, e.length * stepSeconds() * 0.95, t, e.velocity)),
    part(song.chords, (t, e) => kit.chord(e.midis, e.length * stepSeconds() * 0.98, t, 0.7)),
    part(song.melody, (t, e) => kit.lead(e.midi, e.length * stepSeconds() * 0.92, t, e.velocity)),
  ];

  return {
    kit,
    parts,
    dispose() {
      for (const p of parts) p.dispose();
      kit.dispose();
    },
  };
}

function configure(transport: Transport, song: Song, bpm: number) {
  transport.bpm.value = bpm;
  transport.swing = song.swing;
  transport.swingSubdivision = "16n";
  // The parts loop themselves, so the transport just runs.
  transport.loop = false;
}

/** Plays a song in the browser and lets the UI change it while it loops. */
export class LivePlayer {
  private mounted: Mounted | null = null;
  private song: Song | null = null;
  private mutes: Mutes = { ...NO_MUTES };
  private samples: KitSamples = NO_SAMPLES;

  get playing(): boolean {
    return Tone.getTransport().state === "started";
  }

  /** Swaps in a new song. If something is playing, it keeps playing from the same spot. */
  async load(song: Song, bpm = song.bpm, samples: KitSamples = this.samples, mutes: Mutes = this.mutes): Promise<void> {
    this.samples = samples;
    this.mutes = { ...mutes };
    const transport = Tone.getTransport();
    const wasPlaying = this.playing;
    if (wasPlaying) transport.pause();
    this.mounted?.dispose();
    this.song = song;
    configure(transport, song, bpm);
    const m = mount(song, this.mutes, transport, this.samples);
    this.mounted = m;
    await m.kit.ready;
    if (this.mounted !== m) return; // A newer load won.
    if (wasPlaying) transport.start("+0.05");
  }

  /** Lets audio start. Call from inside a click or key press, before any await. */
  unlock(): void {
    void Tone.start();
  }

  async play(): Promise<void> {
    await Tone.start();
    if (!this.song) return;
    const transport = Tone.getTransport();
    transport.position = 0;
    transport.start("+0.05");
  }

  stop(): void {
    Tone.getTransport().stop();
  }

  setBpm(bpm: number): void {
    Tone.getTransport().bpm.rampTo(bpm, 0.05);
  }

  setMuted(layer: Layer, muted: boolean): void {
    this.mutes[layer] = muted;
    if (this.mounted) this.mounted.kit.channels[layer].mute = muted;
  }

  getMutes(): Mutes {
    return { ...this.mutes };
  }

  /** The 16th-note step under the playhead, or -1 when stopped. */
  currentStep(): number {
    const p = this.position();
    return p < 0 ? -1 : Math.floor(p);
  }

  /** Fractional 16th-note position in the loop, for a smooth playhead; -1 when stopped. */
  position(): number {
    if (!this.song || !this.playing) return -1;
    const t = Tone.getTransport();
    const step = t.ticks / (t.PPQ / 4);
    return step % (this.song.bars * STEPS_PER_BAR);
  }

  dispose(): void {
    this.stop();
    this.mounted?.dispose();
    this.mounted = null;
  }
}

/** Renders the loop (twice through, plus the reverb tail) to a WAV file. */
export async function renderWav(
  song: Song,
  bpm: number,
  mutes: Mutes,
  samples: KitSamples = NO_SAMPLES,
  loops = 2,
): Promise<Blob> {
  const loopSeconds = (song.bars * 4 * 60) / bpm;
  const length = loopSeconds * loops;
  const buffer = await Tone.Offline(
    async (ctx) => {
      const transport = ctx.transport;
      configure(transport, song, bpm);
      const m = mount(song, mutes, transport, samples);
      await m.kit.ready;
      transport.start(0);
      transport.stop(length);
    },
    length + 1.5,
    2,
    44100,
  );
  const channels = [0, 1].map((c) => buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)));
  return encodeWav(channels, buffer.sampleRate);
}
