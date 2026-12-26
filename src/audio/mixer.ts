import type { RowId, StyleId } from "../engine/types";
import type { Play } from "./plan";

interface Channel {
  /** Level of Cadence's sound and of the user's, in decibels. */
  kit: number;
  mine: number;
  /** Everything below this is taken out, in Hz. */
  floor: number;
  pan?: number;
  /** How much goes to the room and the echo, 0..1. */
  room?: number;
  echo?: number;
  /** Steps aside when the kick hits. */
  duck?: boolean;
}

interface Desk {
  rows: Record<"kick" | "snare" | "hat" | "extra" | "bass" | "chords" | "melody", Channel>;
  /** Length of the room in seconds, and how bright it is in Hz. */
  room: [number, number];
  /** How far the music drops on a kick, and how long it takes to come back. */
  duck: [number, number];
  /** Highest frequency let through at the end. */
  top: number;
  /** Pushes the whole mix into soft clipping, in decibels. */
  push: number;
  /** Unsteady tape speed. */
  wobble?: boolean;
  /** Level of the dust on the record, in decibels. */
  dust?: number;
}

export const DESKS: Record<StyleId, Desk> = {
  lofi: {
    rows: {
      kick: { kit: -5, mine: 1, floor: 30 },
      snare: { kit: 1, mine: 3, floor: 90, room: 0.16 },
      hat: { kit: -5.5, mine: -2.5, floor: 500, pan: 0.18, room: 0.06 },
      extra: { kit: 2, mine: 2, floor: 70, room: 0.14 },
      bass: { kit: -7, mine: -5, floor: 30 },
      chords: { kit: -8.5, mine: -10, floor: 130, room: 0.22, duck: true },
      melody: { kit: -9, mine: -5, floor: 140, room: 0.26, echo: 0.12, duck: true },
    },
    room: [1.3, 4200],
    duck: [0.62, 0.22],
    top: 12000,
    push: 2,
    wobble: true,
    dust: -37,
  },
  trap: {
    rows: {
      kick: { kit: -8.5, mine: 1, floor: 30 },
      snare: { kit: 1.5, mine: 5, floor: 110, room: 0.2 },
      hat: { kit: -6.5, mine: -4.5, floor: 600, pan: -0.16, room: 0.05 },
      extra: { kit: 2, mine: 2, floor: 70, room: 0.18 },
      bass: { kit: -8.5, mine: -2.5, floor: 26 },
      chords: { kit: -12, mine: -14, floor: 140, room: 0.35, duck: true },
      melody: { kit: -9, mine: -6.5, floor: 140, room: 0.34, echo: 0.24, duck: true },
    },
    room: [2.4, 5200],
    duck: [0.75, 0.16],
    top: 17000,
    push: 2,
  },
  house: {
    rows: {
      kick: { kit: -6.5, mine: 3, floor: 30 },
      snare: { kit: -1.5, mine: -0.5, floor: 160, room: 0.18 },
      hat: { kit: -9.5, mine: -2.5, floor: 700, pan: 0.12, room: 0.05 },
      extra: { kit: -1.5, mine: -1.5, floor: 90, room: 0.16 },
      bass: { kit: -3, mine: -1.5, floor: 30, duck: true },
      chords: { kit: -6.5, mine: -8.5, floor: 160, room: 0.28, echo: 0.14, duck: true },
      melody: { kit: -3.5, mine: -6, floor: 150, room: 0.24, echo: 0.26, duck: true },
    },
    room: [1.7, 6500],
    duck: [0.32, 0.2],
    top: 18000,
    push: 2,
  },
  boombap: {
    rows: {
      kick: { kit: -5.5, mine: 2, floor: 32 },
      snare: { kit: 0, mine: 5.5, floor: 100, room: 0.1 },
      hat: { kit: -6, mine: -6, floor: 600, pan: 0.2, room: 0.04 },
      extra: { kit: 2, mine: 2, floor: 70, room: 0.1 },
      bass: { kit: -5, mine: -3, floor: 32 },
      chords: { kit: -7, mine: -10.5, floor: 140, room: 0.14, duck: true },
      melody: { kit: -9.5, mine: -4.5, floor: 140, room: 0.2, echo: 0.1, duck: true },
    },
    room: [0.8, 4800],
    duck: [0.75, 0.18],
    top: 13000,
    push: 2,
    dust: -42,
  },
};

/** What makes a tape wobble: how often each wheel turns, in Hz, and how far it moves the sound, in seconds. */
const WHEELS = [
  [0.55, 0.0009],
  [5.3, 0.00004],
] as const;

const db = (v: number) => 10 ** (v / 20);

const CURVE = Float32Array.from({ length: 4097 }, (_, i) => Math.tanh((i / 2048 - 1) * 4) * 0.985);

/** The desk one style is mixed on. Works the same for the speakers and for a file. */
export class Mixer {
  readonly out: GainNode;
  private inputs = new Map<string, AudioNode>();
  private ducked: GainNode;
  private open: GainNode;
  private rooms: ConvolverNode;
  private echo: DelayNode;
  private moving: OscillatorNode[] = [];
  private dustGain: GainNode;

  constructor(
    private ctx: BaseAudioContext,
    readonly style: StyleId,
    room: AudioBuffer,
  ) {
    const desk = DESKS[style];
    const gain = (v: number) => new GainNode(ctx, { gain: v });
    this.out = gain(1);
    // The curve covers four times full scale, so a loud moment bends instead of breaking.
    const bend = new WaveShaperNode(ctx, { curve: CURVE, oversample: "2x" });
    const push = gain(db(desk.push) / 4);
    const top = new BiquadFilterNode(ctx, { type: "lowpass", frequency: desk.top, Q: 0.5 });
    const rumble = new BiquadFilterNode(ctx, { type: "highpass", frequency: 26, Q: 0.7 });
    top.connect(rumble).connect(push).connect(bend).connect(this.out);

    this.open = gain(1);
    this.ducked = gain(1);
    this.open.connect(top);
    if (desk.wobble) {
      const tape = new DelayNode(ctx, { delayTime: 0.008, maxDelayTime: 0.05 });
      for (const [rate, depth] of WHEELS) {
        const wheel = new OscillatorNode(ctx, { frequency: rate });
        wheel.connect(gain(depth)).connect(tape.delayTime);
        wheel.start();
        this.moving.push(wheel);
      }
      this.ducked.connect(tape).connect(top);
    } else this.ducked.connect(top);

    this.rooms = new ConvolverNode(ctx, { buffer: room, disableNormalization: true });
    this.rooms.connect(top);
    this.echo = new DelayNode(ctx, { delayTime: 0.4, maxDelayTime: 1.5 });
    const again = gain(0.34);
    const dull = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 2600 });
    this.echo.connect(dull).connect(again).connect(this.echo);
    dull.connect(this.ducked);

    this.dustGain = gain(desk.dust === undefined ? 0 : db(desk.dust));
    this.dustGain.connect(top);
  }

  /** Where a sound goes in. Built when first needed. */
  input(row: RowId, mine: boolean): AudioNode {
    const key = `${row}:${mine}`;
    let node = this.inputs.get(key);
    if (node) return node;
    const c = DESKS[this.style].rows[row.startsWith("extra") ? "extra" : (row as "kick")];
    const start = new GainNode(this.ctx, { gain: db(mine ? c.mine : c.kit) });
    const floor = new BiquadFilterNode(this.ctx, { type: "highpass", frequency: c.floor, Q: 0.7 });
    const pan = new StereoPannerNode(this.ctx, { pan: c.pan ?? 0 });
    start.connect(floor).connect(pan).connect(c.duck ? this.ducked : this.open);
    if (c.room) pan.connect(new GainNode(this.ctx, { gain: c.room })).connect(this.rooms);
    if (c.echo) pan.connect(new GainNode(this.ctx, { gain: c.echo })).connect(this.echo);
    node = start;
    this.inputs.set(key, node);
    return node;
  }

  /** Starts one sound at a time on the clock, `offset` seconds into it. */
  strike(buffer: AudioBuffer, p: Play, time: number, offset = 0): { source: AudioBufferSourceNode; gain: GainNode } {
    const gain = new GainNode(this.ctx, { gain: p.gain });
    if (offset > 0) {
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(p.gain, time + 0.03);
    }
    const source = new AudioBufferSourceNode(this.ctx, { buffer, playbackRate: p.rate });
    source.connect(gain).connect(this.input(p.row, p.mine));
    source.start(time, offset);
    return { source, gain };
  }

  /** The music steps aside for a kick. Call in order of time. */
  duck(time: number) {
    const [depth, back] = DESKS[this.style].duck;
    this.ducked.gain.setTargetAtTime(depth, time, 0.006);
    this.ducked.gain.setTargetAtTime(1, time + 0.045, back / 2.5);
  }

  /**
   * The echo answers a dotted eighth later, whatever the tempo. The tape wobbles a whole number of times
   * per round, so the end of a loop meets its start.
   */
  setTempo(stepSeconds: number, steps: number) {
    this.echo.delayTime.setTargetAtTime(Math.min(1.4, stepSeconds * 3), this.ctx.currentTime, 0.05);
    const round = stepSeconds * steps;
    this.moving.forEach((wheel, i) => {
      wheel.frequency.value = Math.max(1, Math.round(WHEELS[i][0] * round)) / round;
    });
  }

  /** Record noise, for as long as the beat plays. */
  dust(buffer: AudioBuffer, from: number, until?: number): () => void {
    const s = new AudioBufferSourceNode(this.ctx, { buffer, loop: true });
    s.connect(this.dustGain);
    s.start(from);
    if (until !== undefined) s.stop(until);
    return () => s.stop();
  }

  get dusty(): boolean {
    return DESKS[this.style].dust !== undefined;
  }

  /** Fades out and lets go of everything. */
  close(after = 0.08) {
    const now = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(0, now, after / 4);
    setTimeout(() => {
      this.out.disconnect();
      for (const m of this.moving) m.stop();
    }, after * 1000 + 400);
  }
}
