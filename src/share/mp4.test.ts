import { describe, expect, it } from "vitest";
import { encodeWav } from "../audio/wav";
import { audioConfig, PACKET, writeMp4, type AudioTrack, type Chunk, type VideoTrack } from "./mp4";

const FPS = 30;
const RATE = 44100;
const PICTURES = 75;
const PACKETS = Math.ceil((2.5 * RATE) / PACKET);
/** Every chunk filled with a number of its own, so it can be recognised in the file. */
const chunk = (id: number, size: number, time: number, key: boolean): Chunk => ({ data: new Uint8Array(size).fill(id), time, key });

const video = (order: (i: number) => number = (i) => i): VideoTrack => ({
  width: 1080,
  height: 1920,
  fps: FPS,
  description: Uint8Array.of(1, 100, 0, 40),
  color: { primaries: 1, transfer: 1, matrix: 1, full: false },
  chunks: Array.from({ length: PICTURES }, (_, i) => chunk(1 + i, 40 + ((i * 7) % 13), (order(i) * 1e6) / FPS, i % 30 === 0)),
});
const audio = (): AudioTrack => ({
  sampleRate: RATE,
  channels: 2,
  description: Uint8Array.of(0x12, 0x10),
  bitrate: 192_000,
  priming: 1024,
  samples: 2.5 * RATE,
  chunks: Array.from({ length: PACKETS }, (_, i) => chunk(100 + (i % 150), 9 + (i % 5), (i * PACKET * 1e6) / RATE, true)),
});

interface Box {
  type: string;
  at: number;
  body: DataView;
}
const NESTED = ["moov", "trak", "mdia", "minf", "stbl", "edts"];

/** All boxes of a file, the ones inside others too. */
function boxes(bytes: Uint8Array, from = 0, to = bytes.length): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at < to) {
    const size = new DataView(bytes.buffer, bytes.byteOffset + at).getUint32(0);
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    expect(size).toBeGreaterThanOrEqual(8);
    expect(at + size).toBeLessThanOrEqual(to);
    out.push({ type, at, body: new DataView(bytes.buffer, bytes.byteOffset + at + 8, size - 8) });
    if (NESTED.includes(type)) out.push(...boxes(bytes, at + 8, at + size));
    at += size;
  }
  expect(at).toBe(to);
  return out;
}

/** Follows the tables of one track to its chunks, like a player. */
function samples(all: Box[], track: number): { at: number; size: number }[] {
  const find = (type: string) => all.filter((b) => b.type === type)[track].body;
  const [stsc, stsz, stco] = ["stsc", "stsz", "stco"].map(find);
  const count = stsz.getUint32(8);
  const out: { at: number; size: number }[] = [];
  let entry = 0;
  for (let run = 0; run < stco.getUint32(4); run++) {
    while (entry + 1 < stsc.getUint32(4) && stsc.getUint32(8 + (entry + 1) * 12) <= run + 1) entry++;
    let at = stco.getUint32(8 + run * 4);
    for (let k = 0; k < stsc.getUint32(12 + entry * 12); k++) {
      const size = stsz.getUint32(12 + out.length * 4);
      out.push({ at, size });
      at += size;
    }
  }
  expect(out).toHaveLength(count);
  return out;
}

const fileOf = async (v: VideoTrack, a: AudioTrack) => new Uint8Array(await writeMp4(v, a).arrayBuffer());

describe("an MP4 file", () => {
  it("leads a player to every picture and every packet of sound", async () => {
    const [v, a] = [video(), audio()];
    const bytes = await fileOf(v, a);
    const all = boxes(bytes);
    // The index comes before the data, so it starts to play while it is still arriving.
    expect(all.filter((b) => ["ftyp", "moov", "mdat"].includes(b.type)).map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
    [v.chunks, a.chunks].forEach((chunks, track) => {
      samples(all, track).forEach(({ at, size }, i) => expect([...bytes.subarray(at, at + size)]).toEqual([...chunks[i].data]));
    });
  });

  it("knows how long it is, and skips the silence the sound starts with", async () => {
    const all = boxes(await fileOf(video(), audio()));
    const mvhd = all.find((b) => b.type === "mvhd")!.body;
    expect(mvhd.getUint32(16) / mvhd.getUint32(12)).toBe(2.5);
    const [pictures, sound] = all.filter((b) => b.type === "elst").map((b) => [b.body.getUint32(8), b.body.getUint32(12)]);
    expect(pictures).toEqual([2500, 0]);
    expect(sound).toEqual([2500, 1024]);
    const stss = all.find((b) => b.type === "stss")!.body;
    expect(Array.from({ length: stss.getUint32(4) }, (_, i) => stss.getUint32(8 + i * 4))).toEqual([1, 31, 61]);
    expect(all.some((b) => b.type === "ctts")).toBe(false);
  });

  it("shows pictures in the right order when the encoder shuffled them", async () => {
    // Every other picture arrives before the one it follows on the screen.
    const order = (i: number) => (i === 0 || i === PICTURES - 1 ? i : i % 2 ? Math.min(PICTURES - 1, i + 1) : i - 1);
    const all = boxes(await fileOf(video(order), audio()));
    const ctts = all.find((b) => b.type === "ctts")!.body;
    const late = all.find((b) => b.type === "elst")!.body.getUint32(12);
    const shown: number[] = [];
    for (let e = 0; e < ctts.getUint32(4); e++) for (let k = 0; k < ctts.getUint32(8 + e * 8); k++) shown.push(shown.length * 512 + ctts.getUint32(12 + e * 8) - late);
    expect(shown.map((t) => t / 512)).toEqual(Array.from({ length: PICTURES }, (_, i) => order(i)));
  });
});

describe("how an encoder describes its sound", () => {
  const plain = Uint8Array.of(0x12, 0x10);
  /** The way Safari wraps it, with lengths written in one byte or in four. */
  const wrapped = (long: boolean) => {
    const part = (tag: number, body: number[]) => [tag, ...(long ? [0x80, 0x80, 0x80] : []), body.length, ...body];
    return Uint8Array.from(part(3, [0, 0, 0, ...part(4, [0x40, 0x15, ...new Array<number>(11).fill(0), ...part(5, [...plain])]), ...part(6, [2])]));
  };

  it("is found wherever the browser put it", () => {
    for (const d of [plain, wrapped(false), wrapped(true)]) expect([...audioConfig(d)]).toEqual([...plain]);
  });

  it("is refused when it can't be read", () => {
    const odd = wrapped(false);
    odd[odd.length - 2 - 3 - 2] = 9;
    expect(() => audioConfig(odd)).toThrow();
  });
});

describe("a WAV file", () => {
  it("keeps both sides and doesn't fold over when it is too loud", async () => {
    const d = new DataView(await encodeWav([Float32Array.of(0, 0.5, 2), Float32Array.of(-1, -0.5, -2)], 44100).arrayBuffer());
    expect([d.byteLength, d.getUint32(4, true), d.getUint32(40, true)]).toEqual([56, 48, 12]);
    expect([d.getUint16(22, true), d.getUint32(24, true), d.getUint16(34, true)]).toEqual([2, 44100, 16]);
    expect(Array.from({ length: 6 }, (_, i) => d.getInt16(44 + i * 2, true))).toEqual([0, -32768, 16383, -16384, 32767, -32768]);
  });
});
