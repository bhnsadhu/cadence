// Builds the example take: someone humming, knocking on wood and snapping along.
//
//   node scripts/make-example.mjs <folder with the three source recordings as mono 44.1 kHz WAV>
//
// All three are free to use without conditions, from Wikimedia Commons:
//   hum.wav     "Woman humming a nondescript tune" by PSsoundproject, CC0
//               https://commons.wikimedia.org/wiki/File:Woman_humming_a_nondescript_tune.wav
//   knocks.wav  "Knocking on wood or door" by stephan, public domain
//               https://commons.wikimedia.org/wiki/File:Knocking_on_wood_or_door.ogg
//   snaps.wav   "Finger clicks" by cori, public domain
//               https://commons.wikimedia.org/wiki/File:Finger_clicks.ogg
//
// The hum is untouched apart from its volume. The knocks and snaps are cut from their
// recordings and placed where a person tapping along would put them, never exactly on time.
// The same take, as plain WAV at half the rate, is what the engine tests listen to.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const RATE = 44100;
const folder = process.argv[2];
const out = "public/example/take.m4a";
const fixture = "src/engine/fixtures/example.wav";

const HUM = { from: 5.02, seconds: 6.35, level: 0.36 };
/** Where the hum's first beat falls in the take, and how long a 16th note lasts in it. */
const FIRST = 0.39;
const STEP = 60 / 81 / 4;

/** When each clean hit starts in its recording. */
const KNOCKS = [0.762, 4.642, 4.854, 2.468];
const SNAPS = [8.716, 2.483, 9.854, 4.947];

const PLAYED = [
  { step: 0, sound: "knock", level: 0.9, late: 0.004 },
  { step: 4, sound: "snap", level: 0.58, late: -0.009 },
  { step: 7, sound: "knock", level: 0.7, late: 0.012 },
  { step: 10, sound: "knock", level: 0.84, late: -0.006 },
  { step: 12, sound: "snap", level: 0.62, late: 0.008 },
  { step: 16, sound: "knock", level: 0.9, late: -0.004 },
  { step: 20, sound: "snap", level: 0.56, late: 0.011 },
  { step: 23, sound: "knock", level: 0.72, late: -0.01 },
  { step: 26, sound: "knock", level: 0.82, late: 0.007 },
  { step: 28, sound: "snap", level: 0.62, late: -0.005 },
];

function readWav(path) {
  const b = readFileSync(path);
  let at = 12;
  while (b.toString("latin1", at, at + 4) !== "data") at += 8 + b.readUInt32LE(at + 4);
  const length = Math.min(b.readUInt32LE(at + 4), b.length - at - 8) >> 1;
  return Float32Array.from({ length }, (_, i) => b.readInt16LE(at + 8 + i * 2) / 32768);
}

const peak = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);

const hum = readWav(join(folder, "hum.wav")).slice(HUM.from * RATE, (HUM.from + HUM.seconds) * RATE);
const sources = {
  knock: { samples: readWav(join(folder, "knocks.wav")), hits: KNOCKS, seconds: 0.2, used: 0 },
  snap: { samples: readWav(join(folder, "snaps.wav")), hits: SNAPS, seconds: 0.16, used: 0 },
};

const gain = HUM.level / peak(hum);
const take = hum.map((v, i) => v * gain * Math.min(1, i / 2000, (hum.length - i) / 4000));
for (const p of PLAYED) {
  const source = sources[p.sound];
  const hit = source.hits[source.used++ % source.hits.length];
  const lead = Math.round(0.004 * RATE);
  const cut = source.samples.slice(hit * RATE - lead, (hit + source.seconds) * RATE);
  const loud = p.level / peak(cut);
  const start = Math.round((FIRST + p.step * STEP + p.late) * RATE) - lead;
  cut.forEach((v, i) => {
    const fade = Math.min(1, i / (lead / 2), (cut.length - i) / (0.06 * RATE));
    if (start + i < take.length) take[start + i] += v * loud * fade;
  });
}
const top = peak(take);

const wav = Buffer.alloc(44 + take.length * 2);
wav.write("RIFF", 0);
wav.writeUInt32LE(36 + take.length * 2, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(RATE, 24);
wav.writeUInt32LE(RATE * 2, 28);
wav.writeUInt16LE(2, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(take.length * 2, 40);
take.forEach((v, i) => wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, (v / Math.max(1, top / 0.95)))) * 32767), 44 + i * 2));
const plain = join(folder, "take.wav");
writeFileSync(plain, wav);
execFileSync("afconvert", ["-f", "m4af", "-d", "aac", "-b", "96000", plain, out]);
execFileSync("afconvert", ["-f", "WAVE", "-d", "LEI16@22050", plain, fixture]);
console.log(`${out}: ${(take.length / RATE).toFixed(2)}s, peak ${top.toFixed(2)}`);
