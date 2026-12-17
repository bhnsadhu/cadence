/** Raw microphone capture. Returns mono PCM so analysis never depends on a codec. */

const WORKLET = `
class Capture extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("humbeat-capture", Capture);
`;

export interface Take {
  samples: Float32Array;
  sampleRate: number;
}

export interface RecordingSession {
  /** Stops capture and returns everything recorded so far. */
  stop(): Take;
  /** Discards the take and releases the microphone. */
  cancel(): void;
}

export class MicError extends Error {
  constructor(
    public readonly reason: "denied" | "missing" | "unsupported" | "other",
    message: string,
  ) {
    super(message);
  }
}

export async function startRecording(onLevel: (level: number) => void): Promise<RecordingSession> {
  if (!navigator.mediaDevices?.getUserMedia || typeof AudioWorkletNode === "undefined") {
    throw new MicError("unsupported", "This browser can't record audio.");
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      // Processing meant for calls smears taps and ducks humming, so turn it off.
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (e) {
    const name = (e as DOMException)?.name;
    if (name === "NotAllowedError" || name === "SecurityError") {
      throw new MicError("denied", "Microphone access is blocked.");
    }
    if (name === "NotFoundError" || name === "OverconstrainedError") {
      throw new MicError("missing", "No microphone found.");
    }
    throw new MicError("other", "Couldn't start the microphone.");
  }

  const ctx = new AudioContext();
  const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
  try {
    await ctx.audioWorklet.addModule(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "humbeat-capture");
  const chunks: Float32Array[] = [];
  let length = 0;
  node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
    chunks.push(ev.data);
    length += ev.data.length;
    let s = 0;
    for (let i = 0; i < ev.data.length; i++) s += ev.data[i] * ev.data[i];
    onLevel(Math.min(1, Math.sqrt(s / ev.data.length) * 4));
  };
  source.connect(node);
  // Some browsers only run a worklet that reaches the destination. Route it through silence.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  await ctx.resume();

  const release = () => {
    node.port.onmessage = null;
    source.disconnect();
    node.disconnect();
    stream.getTracks().forEach((t) => t.stop());
    void ctx.close();
  };

  return {
    stop() {
      release();
      const samples = new Float32Array(length);
      let off = 0;
      for (const c of chunks) {
        samples.set(c, off);
        off += c.length;
      }
      return { samples, sampleRate: ctx.sampleRate };
    },
    cancel: release,
  };
}
