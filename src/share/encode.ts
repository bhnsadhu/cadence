import type { Bank } from "../audio/bank";
import { render } from "../audio/render";
import { RATE } from "../sound/synth";
import { drawClip, HEIGHT, WIDTH, type Film } from "./clip";
import { audioConfig, PACKET, writeMp4, type Chunk, type VideoTrack } from "./mp4";
import type { Story } from "./story";

export const FPS = 30;

export interface MakeOptions {
  /** How far it is, 0 to 1. */
  onProgress(part: number): void;
  signal: AbortSignal;
}

/** Everything that is heard in the clip: the recording as it was, the fill, and the beat. */
export async function soundtrack(story: Story, bank: Bank): Promise<AudioBuffer> {
  await bank.prepare(story.cues.flatMap((c) => ("play" in c ? [c.play] : [])));
  return render(story.beat, bank, story.has, {
    loops: story.loops,
    lead: story.dropAt,
    tail: story.seconds - story.endAt,
    ending: true,
    extra(ctx, mixer) {
      for (const cue of story.cues) {
        if ("play" in cue) {
          const buffer = bank.get(cue.play.asset);
          if (buffer) mixer.strike(buffer, cue.play, cue.at);
          continue;
        }
        const { samples, rate } = cue.take;
        const loud = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0.01);
        const buffer = new AudioBuffer({ length: samples.length, sampleRate: rate });
        buffer.copyToChannel(samples as Float32Array<ArrayBuffer>, 0);
        const gain = new GainNode(ctx, { gain: 0 });
        gain.gain.setValueAtTime(0, cue.at);
        gain.gain.linearRampToValueAtTime(0.8 / loud, cue.at + 0.01);
        gain.gain.setValueAtTime(0.8 / loud, cue.at + cue.seconds - 0.05);
        gain.gain.linearRampToValueAtTime(0, cue.at + cue.seconds);
        const source = new AudioBufferSourceNode(ctx, { buffer });
        source.connect(gain).connect(ctx.destination);
        source.start(cue.at, cue.from, cue.seconds);
      }
      mixer.out.gain.setValueAtTime(1, story.seconds - 0.7);
      mixer.out.gain.linearRampToValueAtTime(0, story.seconds - 0.02);
    },
  });
}

/** Makes the file to post. Fast where the browser can encode by itself, otherwise it plays through once. */
export async function makeClip(film: Film, sound: AudioBuffer, o: MakeOptions): Promise<Blob> {
  const setup = await canEncode();
  return setup ? encodeClip(film, sound, setup, o) : recordClip(film, sound, o);
}

interface Setup {
  video: VideoEncoderConfig;
  audio: AudioEncoderConfig;
}

async function canEncode(): Promise<Setup | null> {
  if (typeof VideoEncoder === "undefined" || typeof AudioEncoder === "undefined") return null;
  const audio: AudioEncoderConfig = { codec: "mp4a.40.2", sampleRate: RATE, numberOfChannels: 2, bitrate: 192_000 };
  try {
    if (!(await AudioEncoder.isConfigSupported(audio)).supported) return null;
    // High, Main and Baseline profile, all at a level that phones play.
    for (const codec of ["avc1.640028", "avc1.4d0028", "avc1.420028"]) {
      const video: VideoEncoderConfig = { codec, width: WIDTH, height: HEIGHT, bitrate: 6_000_000, framerate: FPS, latencyMode: "quality", avc: { format: "avc" } };
      if ((await VideoEncoder.isConfigSupported(video)).supported) return { video, audio };
    }
  } catch {
    // An older browser that knows the names but not the formats.
  }
  return null;
}

const chunkOf = (c: EncodedVideoChunk | EncodedAudioChunk): Chunk => {
  const data = new Uint8Array(c.byteLength);
  c.copyTo(data);
  return { data, time: c.timestamp, key: c.type === "key" };
};

const bytesOf = (d: AllowSharedBufferSource): Uint8Array => (ArrayBuffer.isView(d) ? new Uint8Array(d.buffer as ArrayBuffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d as ArrayBuffer).slice());

/** Lets the page breathe between pictures. */
const pause = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

async function encodeClip(film: Film, sound: AudioBuffer, setup: Setup, { onProgress, signal }: MakeOptions): Promise<Blob> {
  const { seconds } = film.story;
  const pictures: Chunk[] = [];
  const packets: Chunk[] = [];
  let look: VideoDecoderConfig | undefined;
  let tone: AudioDecoderConfig | undefined;
  let broken: Error | null = null;
  const error = (e: Error) => (broken ??= e);

  const audio = new AudioEncoder({
    error,
    output(c, meta) {
      packets.push(chunkOf(c));
      tone ??= meta?.decoderConfig;
    },
  });
  audio.configure(setup.audio);
  const left = sound.getChannelData(0);
  const right = sound.getChannelData(1);
  const SOME = PACKET * 16;
  for (let at = 0; at < sound.length; at += SOME) {
    const n = Math.min(SOME, sound.length - at);
    const data = new Float32Array(n * 2);
    data.set(left.subarray(at, at + n));
    data.set(right.subarray(at, at + n), n);
    const piece = new AudioData({ format: "f32-planar", sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2, timestamp: (at / RATE) * 1e6, data });
    audio.encode(piece);
    piece.close();
  }

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext("2d", { alpha: false })!;
  const video = new VideoEncoder({
    error,
    output(c, meta) {
      pictures.push(chunkOf(c));
      look ??= meta?.decoderConfig;
    },
  });
  video.configure(setup.video);
  const total = Math.round(seconds * FPS);
  try {
    for (let i = 0; i < total; i++) {
      if (signal.aborted) throw new DOMException("Stopped", "AbortError");
      if (broken) throw broken;
      drawClip(g, film, i / FPS);
      const picture = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      video.encode(picture, { keyFrame: i % (FPS * 2) === 0 });
      picture.close();
      if (i % 2 === 0) await pause();
      while (video.encodeQueueSize > 6 && !broken) await new Promise((r) => setTimeout(r, 4));
      onProgress((i / total) * 0.97);
    }
    await Promise.all([video.flush(), audio.flush()]);
    if (broken) throw broken;
  } finally {
    if (video.state !== "closed") video.close();
    if (audio.state !== "closed") audio.close();
  }
  if (!look?.description || !tone?.description) throw new Error("The encoder didn't describe its stream.");
  const priming = await primingOf(packets, tone, sound);
  onProgress(1);
  return writeMp4(
    { width: WIDTH, height: HEIGHT, fps: FPS, description: bytesOf(look.description), color: colorOf(look.colorSpace), chunks: pictures },
    { sampleRate: RATE, channels: 2, description: audioConfig(bytesOf(tone.description)), bitrate: 192_000, priming, samples: sound.length, chunks: packets },
  );
}

/** The names browsers use for colour, as the numbers the file wants. */
function colorOf(c: VideoColorSpaceInit | undefined): VideoTrack["color"] {
  const primaries: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6 };
  const transfer: Record<string, number> = { bt709: 1, smpte170m: 6, "iec61966-2-1": 13 };
  const matrix: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6 };
  if (!c?.primaries || !c.transfer || !c.matrix) return undefined;
  const found = { primaries: primaries[c.primaries], transfer: transfer[c.transfer], matrix: matrix[c.matrix], full: c.fullRange === true };
  return found.primaries && found.transfer && found.matrix !== undefined ? found : undefined;
}

/**
 * Every AAC encoder starts with a little silence, each with its own length. Decodes the start again
 * and compares it with the original, so taps and dots stay together.
 */
async function primingOf(packets: Chunk[], config: AudioDecoderConfig, sound: AudioBuffer): Promise<number> {
  const HEAR = Math.min(packets.length, 100);
  const heard = new Float32Array(HEAR * PACKET + PACKET * 4);
  let filled = 0;
  try {
    const decoder = new AudioDecoder({
      error() {},
      output(d) {
        const part = new Float32Array(d.numberOfFrames);
        d.copyTo(part, { planeIndex: 0, format: "f32-planar" });
        heard.set(part.subarray(0, Math.max(0, heard.length - filled)), filled);
        filled += d.numberOfFrames;
        d.close();
      },
    });
    decoder.configure(config);
    for (const p of packets.slice(0, HEAR)) decoder.decode(new EncodedAudioChunk({ type: "key", timestamp: p.time, data: p.data }));
    await decoder.flush();
    decoder.close();
  } catch {
    return USUAL_PRIMING;
  }
  // Compare around the loudest moment.
  const original = sound.getChannelData(0);
  const reach = Math.min(filled, original.length) - 6000;
  let loudest = 0;
  for (let i = 0; i < reach; i++) if (Math.abs(original[i]) > Math.abs(original[loudest])) loudest = i;
  const from = Math.max(0, loudest - 400);
  let best = { score: -Infinity, late: 0 };
  for (let late = 0; late <= 4096; late++) {
    let score = 0;
    for (let i = from; i < from + 2000; i += 1) score += original[i] * (heard[i + late] ?? 0);
    if (score > best.score) best = { score, late };
  }
  return best.score > 0 ? best.late : USUAL_PRIMING;
}
const USUAL_PRIMING = 1024;

/** The slow way: plays the clip once, without a sound, and records it. */
async function recordClip(film: Film, sound: AudioBuffer, { onProgress, signal }: MakeOptions): Promise<Blob> {
  const types = ["video/mp4;codecs=avc1.640028,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
  const type = typeof MediaRecorder === "undefined" ? undefined : types.find((t) => MediaRecorder.isTypeSupported(t));
  if (!type) throw new Error("This browser can't make videos.");
  const canvas = document.createElement("canvas");
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const g = canvas.getContext("2d", { alpha: false })!;
  drawClip(g, film, 0);
  const ctx = new AudioContext({ sampleRate: RATE });
  const out = new MediaStreamAudioDestinationNode(ctx);
  const source = new AudioBufferSourceNode(ctx, { buffer: sound });
  source.connect(out);
  const stream = new MediaStream([...canvas.captureStream(FPS).getVideoTracks(), ...out.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6_000_000, audioBitsPerSecond: 192_000 });
  const parts: Blob[] = [];
  recorder.ondataavailable = (e) => parts.push(e.data);
  try {
    await ctx.resume();
    const done = new Promise<void>((resolve, reject) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => reject(new Error("The recording stopped."));
      signal.addEventListener("abort", () => reject(new DOMException("Stopped", "AbortError")));
    });
    recorder.start(1000);
    const begins = ctx.currentTime + 0.05;
    source.start(begins);
    const tick = setInterval(() => {
      const t = Math.max(0, ctx.currentTime - begins);
      drawClip(g, film, Math.min(t, film.story.seconds - 0.001));
      onProgress(Math.min(1, t / film.story.seconds));
      if (t >= film.story.seconds && recorder.state === "recording") recorder.stop();
    }, 1000 / FPS);
    try {
      await done;
    } finally {
      clearInterval(tick);
    }
  } finally {
    for (const t of stream.getTracks()) t.stop();
    void ctx.close();
  }
  return new Blob(parts, { type: type.split(";")[0] });
}
