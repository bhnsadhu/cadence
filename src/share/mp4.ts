/** One picture or a few milliseconds of sound, as the encoder made it. Times are in microseconds. */
export interface Chunk {
  data: Uint8Array<ArrayBuffer>;
  time: number;
  key: boolean;
}

export interface VideoTrack {
  width: number;
  height: number;
  /** Pictures per second. */
  fps: number;
  /** The encoder's own description of the stream, an avcC record. */
  description: Uint8Array;
  color?: { primaries: number; transfer: number; matrix: number; full: boolean };
  chunks: Chunk[];
}

export interface AudioTrack {
  sampleRate: number;
  channels: number;
  /** An AudioSpecificConfig. */
  description: Uint8Array;
  bitrate: number;
  /** Samples of silence the encoder put in front. Players skip them. */
  priming: number;
  /** Length of the real sound, in samples. */
  samples: number;
  chunks: Chunk[];
}

/**
 * The AudioSpecificConfig in an encoder's description. Most browsers hand over just that. Safari puts
 * it in a whole ES descriptor, the way Apple's own files carry it.
 */
export function audioConfig(d: Uint8Array): Uint8Array {
  if (d[0] !== 3) return d;
  let at = 0;
  const open = () => {
    const tag = d[at++];
    let size = 0;
    let byte: number;
    do {
      byte = d[at++];
      size = (size << 7) | (byte & 127);
    } while (byte & 128);
    return { tag, size };
  };
  open();
  const flags = d[at + 2];
  at += 3;
  if (flags & 128) at += 2;
  if (flags & 64) at += d[at] + 1;
  if (flags & 32) at += 2;
  open();
  at += 13;
  const { tag, size } = open();
  if (tag !== 5) throw new Error("The encoder described its sound in a way this doesn't know.");
  return d.slice(at, at + size);
}

type Part = Uint8Array | number[] | string;

const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const u32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const zeros = (n: number) => new Array<number>(n).fill(0);
/** 1 in the 16.16 notation of the format. */
const ONE = u32(0x10000);
const UPRIGHT = [ONE, zeros(12), ONE, zeros(12), u32(0x40000000)].flat();

function join(parts: Part[]): Uint8Array<ArrayBuffer> {
  const bytes = parts.map((p) => (typeof p === "string" ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : p instanceof Uint8Array ? p : Uint8Array.from(p)));
  const out = new Uint8Array(bytes.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of bytes) {
    out.set(b, at);
    at += b.length;
  }
  return out;
}

function box(type: string, ...parts: Part[]): Uint8Array {
  const body = join(parts);
  return join([u32(body.length + 8), type, body]);
}

const full = (type: string, version: number, flags: number, ...parts: Part[]) => box(type, [version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255], ...parts);

/** Runs of equal values, the way the tables of the format want them. */
function runs(values: number[]): number[] {
  const out: number[] = [];
  let count = 0;
  let entries = 0;
  values.forEach((v, i) => {
    count++;
    if (values[i + 1] === v) return;
    out.push(...u32(count), ...u32(v));
    count = 0;
    entries++;
  });
  return [...u32(entries), ...out];
}

interface Laid {
  /** Where each run of chunks starts in the file, and how many are in it. */
  runs: { at: number; count: number }[];
}

const CLOCK = 1000;
/** Half a second of pictures, then half a second of sound, so a player never has to look far ahead. */
const TURN = 500_000;

/** Puts pictures and sound into one MP4 file that starts to play before all of it has arrived. */
export function writeMp4(video: VideoTrack, audio: AudioTrack): Blob {
  const head = box("ftyp", "isom", u32(512), "isomiso2avc1mp41");
  const order: { track: 0 | 1; chunks: Chunk[] }[] = [];
  const left = [video.chunks.slice(), audio.chunks.slice()];
  for (let until = TURN; left[0].length || left[1].length; until += TURN) {
    for (const track of [0, 1] as const) {
      const n = left[track].findIndex((c) => c.time >= until);
      const chunks = left[track].splice(0, n < 0 ? left[track].length : n);
      if (chunks.length) order.push({ track, chunks });
    }
  }
  const lay = (from: number): [Laid, Laid] => {
    const laid: [Laid, Laid] = [{ runs: [] }, { runs: [] }];
    let at = from;
    for (const { track, chunks } of order) {
      laid[track].runs.push({ at, count: chunks.length });
      for (const c of chunks) at += c.data.length;
    }
    return laid;
  };
  // The index comes first and says where everything is, so its own size has to be known.
  const size = index(video, audio, lay(0)).length;
  const moov = index(video, audio, lay(head.length + size + 8));
  const bytes = order.reduce((n, o) => n + o.chunks.reduce((m, c) => m + c.data.length, 0), 0);
  return new Blob([head as BlobPart, moov as BlobPart, join([u32(bytes + 8), "mdat"]), ...order.flatMap((o) => o.chunks.map((c) => c.data))], { type: "video/mp4" });
}

function index(video: VideoTrack, audio: AudioTrack, laid: [Laid, Laid]): Uint8Array {
  const pictures = (video.chunks.length / video.fps) * CLOCK;
  const sound = (audio.samples / audio.sampleRate) * CLOCK;
  const long = Math.round(Math.max(pictures, sound));
  return box(
    "moov",
    full("mvhd", 0, 0, zeros(8), u32(CLOCK), u32(long), ONE, u16(0x100), zeros(10), UPRIGHT, zeros(24), u32(3)),
    pictureTrack(video, laid[0], Math.round(pictures)),
    soundTrack(audio, laid[1], Math.round(sound)),
  );
}

const trackHead = (id: number, long: number, volume: number, width: number, height: number) =>
  full("tkhd", 0, 3, zeros(8), u32(id), zeros(4), u32(long), zeros(8), u16(0), u16(id - 1), u16(volume), zeros(2), UPRIGHT, u32(width * 0x10000), u32(height * 0x10000));

const mediaHead = (clock: number, long: number) => full("mdhd", 0, 0, zeros(8), u32(clock), u32(long), u16(0x55c4), zeros(2));
const handler = (type: string, name: string) => full("hdlr", 0, 0, zeros(4), type, zeros(12), `${name}\0`);
const whereabouts = box("dinf", full("dref", 0, 0, u32(1), full("url ", 0, 1)));
/** Which part of the media to play, in media units. */
const edit = (long: number, from: number) => box("edts", full("elst", 0, 0, u32(1), u32(long), u32(from), ONE));

function tables(chunks: Chunk[], laid: Laid): Uint8Array[] {
  const perRun: number[] = [];
  let entries = 0;
  laid.runs.forEach((r, i) => {
    if (i > 0 && laid.runs[i - 1].count === r.count) return;
    perRun.push(...u32(i + 1), ...u32(r.count), ...u32(1));
    entries++;
  });
  return [
    full("stsc", 0, 0, u32(entries), perRun),
    full("stsz", 0, 0, u32(0), u32(chunks.length), chunks.flatMap((c) => u32(c.data.length))),
    full("stco", 0, 0, u32(laid.runs.length), laid.runs.flatMap((r) => u32(r.at))),
  ];
}

function pictureTrack(v: VideoTrack, laid: Laid, long: number): Uint8Array {
  const clock = v.fps * 512;
  // Encoders may hand pictures over in another order than they are shown in.
  const shown = v.chunks.map((c, i) => Math.round((c.time * v.fps) / 1e6) - i);
  const late = Math.max(0, -Math.min(...shown));
  const moved = shown.some((s) => s !== 0);
  const color = v.color && box("colr", "nclx", u16(v.color.primaries), u16(v.color.transfer), u16(v.color.matrix), [v.color.full ? 128 : 0]);
  const sample = box(
    "avc1",
    zeros(6),
    u16(1),
    zeros(16),
    u16(v.width),
    u16(v.height),
    u32(0x480000),
    u32(0x480000),
    zeros(4),
    u16(1),
    zeros(32),
    u16(24),
    u16(0xffff),
    box("avcC", v.description),
    ...(color ? [color] : []),
  );
  const keys = v.chunks.flatMap((c, i) => (c.key ? [i + 1] : []));
  return box(
    "trak",
    trackHead(1, long, 0, v.width, v.height),
    edit(long, late * 512),
    box(
      "mdia",
      mediaHead(clock, v.chunks.length * 512),
      handler("vide", "Pictures"),
      box(
        "minf",
        full("vmhd", 0, 1, zeros(8)),
        whereabouts,
        box(
          "stbl",
          full("stsd", 0, 0, u32(1), sample),
          full("stts", 0, 0, u32(1), u32(v.chunks.length), u32(512)),
          ...(moved ? [full("ctts", 0, 0, runs(shown.map((s) => (s + late) * 512)))] : []),
          full("stss", 0, 0, u32(keys.length), keys.flatMap(u32)),
          ...tables(v.chunks, laid),
        ),
      ),
    ),
  );
}

/** Samples in one packet of AAC. */
export const PACKET = 1024;

function soundTrack(a: AudioTrack, laid: Laid, long: number): Uint8Array {
  const descriptor = (tag: number, ...parts: Part[]) => {
    const body = join(parts);
    return join([[tag, 0x80, 0x80, 0x80, body.length], body]);
  };
  const esds = full(
    "esds",
    0,
    0,
    descriptor(
      3,
      u16(1),
      [0],
      descriptor(4, [0x40, 0x15], zeros(3), u32(a.bitrate), u32(a.bitrate), descriptor(5, a.description)),
      descriptor(6, [2]),
    ),
  );
  const sample = box("mp4a", zeros(6), u16(1), zeros(8), u16(a.channels), u16(16), zeros(4), u32(a.sampleRate * 0x10000), esds);
  return box(
    "trak",
    trackHead(2, long, 0x100, 0, 0),
    edit(long, a.priming),
    box(
      "mdia",
      mediaHead(a.sampleRate, a.chunks.length * PACKET),
      handler("soun", "Sound"),
      box(
        "minf",
        full("smhd", 0, 0, zeros(4)),
        whereabouts,
        box(
          "stbl",
          full("stsd", 0, 0, u32(1), sample),
          full("stts", 0, 0, u32(1), u32(a.chunks.length), u32(PACKET)),
          // Sound packets lean on the one before, so a player starts one early.
          full("sgpd", 1, 0, "roll", u32(2), u32(1), u16(0xffff)),
          full("sbgp", 0, 0, "roll", u32(1), u32(a.chunks.length), u32(1)),
          ...tables(a.chunks, laid),
        ),
      ),
    ),
  );
}
