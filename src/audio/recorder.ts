import { Live } from "../sound/live";
import { session } from "./context";

/** A recording: mono samples, never a compressed file, so nothing is lost before it is analyzed. */
export interface Take {
  samples: Float32Array;
  rate: number;
}

export type MicProblem = "blocked" | "missing" | "unsupported" | "busy";

export class MicError extends Error {
  constructor(readonly reason: MicProblem) {
    super(`Microphone: ${reason}`);
  }
}

export interface ListenOptions {
  /** Longest recording, in seconds. */
  longest?: number;
  /** This much silence ends it, in seconds. */
  silence?: number;
  /** The first sound was heard. */
  onStart(live: Live): void;
  /** The recording is over: stopped, gone quiet, or full. Null when there was no sound in it. */
  onEnd(take: Take | null): void;
}

export interface Listening {
  /** How loud the room is right now, 0..1. */
  level(): number;
  stop(): void;
  cancel(): void;
}

/** Kept from before the first sound, so its start isn't clipped. */
const LEAD = 0.35;
/** The key or button that was pressed to get here is not part of the music. */
const DEAF = 0.3;

/** Opens the microphone and waits for a sound. */
export async function listenForSound(o: ListenOptions): Promise<Listening> {
  const { longest = 8, silence = 2.5 } = o;
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") throw new MicError("unsupported");
  session("play-and-record");
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // Clean-up meant for calls smears taps and mutes humming.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") throw new MicError("blocked");
    if (name === "NotFoundError" || name === "OverconstrainedError") throw new MicError("missing");
    throw new MicError("busy");
  }

  const ctx = new AudioContext();
  let open = true;
  const release = () => {
    if (!open) return;
    open = false;
    node.port.onmessage = null;
    source.disconnect();
    node.disconnect();
    for (const t of stream.getTracks()) t.stop();
    void ctx.close();
    session("playback");
  };
  let node: AudioWorkletNode;
  let source: MediaStreamAudioSourceNode;
  try {
    await ctx.audioWorklet.addModule("/capture.js");
    source = ctx.createMediaStreamSource(stream);
    node = new AudioWorkletNode(ctx, "cadence-capture");
    source.connect(node);
    // Some browsers only run what leads to the speakers, so lead it there, silently.
    node.connect(new GainNode(ctx, { gain: 0 })).connect(ctx.destination);
    await ctx.resume();
  } catch {
    for (const t of stream.getTracks()) t.stop();
    void ctx.close();
    throw new MicError("unsupported");
  }

  const rate = ctx.sampleRate;
  const chunks: Float32Array[] = [];
  let kept = 0;
  let heard = 0;
  let room = 1;
  let level = 0;
  let live: Live | null = null;
  let lastSound = 0;

  const finish = () => {
    if (!open) return;
    release();
    if (!live) return o.onEnd(null);
    const samples = new Float32Array(kept);
    let at = 0;
    for (const c of chunks) {
      samples.set(c, at);
      at += c.length;
    }
    o.onEnd({ samples, rate });
  };

  node.port.onmessage = ({ data }: MessageEvent<Float32Array>) => {
    let sum = 0;
    let top = 0;
    for (const v of data) {
      sum += v * v;
      top = Math.max(top, Math.abs(v));
    }
    const now = Math.sqrt(sum / data.length);
    level += (Math.min(1, now * 5) - level) * 0.3;
    heard += data.length;
    chunks.push(data);
    kept += data.length;

    if (!live) {
      while (kept - chunks[0].length > LEAD * rate) kept -= chunks.shift()!.length;
      const time = heard / rate;
      if (time < 0.08) return; // the first few blocks can be empty or click
      room = Math.min(room, Math.max(now, 0.0004));
      if (time < DEAF || !(now > Math.max(0.004, room * 4) || top > Math.max(0.03, room * 14))) return;
      live = new Live(rate, room);
      for (const c of chunks) live.add(c);
      lastSound = live.seconds;
      o.onStart(live);
      return;
    }
    live.add(data);
    if (now > Math.max(0.003, room * 3)) lastSound = live.seconds;
    if (live.seconds >= longest + LEAD || live.seconds - lastSound > silence) finish();
  };

  return { level: () => live?.level ?? level, stop: finish, cancel: release };
}
