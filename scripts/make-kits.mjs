// Makes the drum sounds in public/kits: node scripts/make-kits.mjs <folder with the recordings>
//
// Lofi and Boom bap are made from recordings in "Virtuosity Drums" by Versilian Studios and
// Karoryfer Samples (CC0), https://github.com/sfzinstruments/virtuosity_drums, converted to
// 16-bit 44.1 kHz WAV under their own names. Trap and House are drum-machine sounds, made here.
//
// To use a sound of your own, replace the file. Nothing else has to change.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RATE = 44100;
const folder = process.argv[2];
if (!folder) throw new Error("Usage: node scripts/make-kits.mjs <folder with the recordings>");

function readWav(name) {
  const b = readFileSync(join(folder, `${name}.wav`));
  let at = 12;
  let channels = 1;
  while (at + 8 <= b.length) {
    const id = b.toString("latin1", at, at + 4);
    const size = b.readUInt32LE(at + 4);
    if (id === "fmt ") {
      channels = b.readUInt16LE(at + 10);
      if (b.readUInt32LE(at + 12) !== RATE) throw new Error(`${name} is not 44.1 kHz`);
    }
    if (id === "data") {
      const frames = Math.floor(Math.min(size, b.length - at - 8) / 2 / channels);
      return Float64Array.from({ length: frames }, (_, i) => {
        let s = 0;
        for (let c = 0; c < channels; c++) s += b.readInt16LE(at + 8 + (i * channels + c) * 2) / 32768;
        return s / channels;
      });
    }
    at += 8 + size + (size & 1);
  }
  throw new Error(`${name} has no audio`);
}

function writeWav(path, x) {
  const b = Buffer.alloc(44 + x.length * 2);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + x.length * 2, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(x.length * 2, 40);
  x.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  writeFileSync(path, b);
}

// ---- small tools ----

const make = (seconds, f) => Float64Array.from({ length: Math.round(seconds * RATE) }, (_, i) => f(i / RATE, i));
const peak = (x) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
const gain = (x, g) => x.map((v) => v * g);
const level = (x, to = 1) => gain(x, to / (peak(x) || 1));
const mix = (...parts) => {
  const out = new Float64Array(Math.max(...parts.map((p) => p.length)));
  for (const p of parts) p.forEach((v, i) => (out[i] += v));
  return out;
};
const delay = (x, seconds) => {
  const n = Math.round(seconds * RATE);
  const out = new Float64Array(x.length + n);
  out.set(x, n);
  return out;
};
/** Starts the sound at its first real sample, so every hit lands on time. */
const trim = (x, threshold = 0.03) => {
  const p = peak(x) * threshold;
  let i = 0;
  while (i < x.length && Math.abs(x[i]) < p) i++;
  return x.slice(Math.max(0, i - 8));
};
/** Fades out exponentially: 60 dB down after `seconds`. */
const fall = (x, seconds, hold = 0) => x.map((v, i) => v * Math.exp((-6.9 * Math.max(0, i / RATE - hold)) / seconds));
const cut = (x, seconds) => {
  const n = Math.min(x.length, Math.round(seconds * RATE));
  const fade = Math.round(0.012 * RATE);
  return x.slice(0, n).map((v, i) => v * Math.min(1, (n - i) / fade));
};
const drive = (x, amount) => x.map((v) => Math.tanh(v * amount) / Math.tanh(amount));

/** Plays a recording slower or faster. Below 1 is lower and longer. */
function pitch(x, ratio) {
  const n = Math.floor(x.length / ratio);
  const reach = 16;
  const band = Math.min(1, 1 / ratio);
  return Float64Array.from({ length: n }, (_, i) => {
    const at = i * ratio;
    const k = Math.floor(at);
    let s = 0;
    for (let j = k - reach + 1; j <= k + reach; j++) {
      const d = at - j;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * d) / reach);
      const y = d === 0 ? 1 : Math.sin(Math.PI * d * band) / (Math.PI * d * band);
      s += (x[j] ?? 0) * y * w * band;
    }
    return s;
  });
}

function filter(x, type, freq, q = Math.SQRT1_2) {
  const w = (2 * Math.PI * freq) / RATE;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const b = { low: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2], high: [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2], band: [alpha, 0, -alpha] }[type];
  const a = [1 + alpha, -2 * cos, 1 - alpha];
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  return x.map((v) => {
    const y = (b[0] * v + b[1] * x1 + b[2] * x2 - a[1] * y1 - a[2] * y2) / a[0];
    x2 = x1;
    x1 = v;
    y2 = y1;
    y1 = y;
    return y;
  });
}
const low = (x, f, q) => filter(x, "low", f, q);
const high = (x, f, q) => filter(x, "high", f, q);
const band = (x, f, q) => filter(x, "band", f, q);

/** The grain of an old sampler: fewer bits, a lower sample rate, no smoothing. */
function sampler(x, bits = 12, rate = 26040) {
  const steps = 2 ** (bits - 1);
  let held = 0;
  let next = 0;
  return x.map((v, i) => {
    if (i >= next) {
      held = Math.round(v * steps) / steps;
      next += RATE / rate;
    }
    return held;
  });
}

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const noise = (seconds, seed) => {
  const r = random(seed);
  return make(seconds, () => r() * 2 - 1);
};
/** A sine whose pitch falls from `from` to `to`. The heart of every drum-machine kick. */
function sweep(seconds, from, to, time, shape = Math.sin) {
  let phase = 0;
  return make(seconds, (t) => {
    phase += (2 * Math.PI * (to + (from - to) * Math.exp(-t / time))) / RATE;
    return shape(phase);
  });
}
/** Six square waves that share no harmonics: the metal in a drum-machine cymbal. */
const metal = (seconds, tune = 1) => {
  const f = [205.3, 304.4, 369.6, 522.7, 540, 800].map((v) => v * tune);
  return make(seconds, (t) => f.reduce((s, v) => s + ((t * v) % 1 < 0.5 ? 1 : -1), 0) / 6);
};
/** Several hands never clap at quite the same time. */
const clap = (seconds, seed, tail, tone = 1150) => {
  const n = noise(seconds, seed);
  const starts = [0, 0.0105, 0.0215];
  return band(
    n.map((v, i) => {
      const t = i / RATE;
      const hands = starts.reduce((s, at) => s + (t >= at ? Math.exp(-(t - at) / 0.0045) : 0), 0);
      const room = t >= 0.03 ? 0.75 * Math.exp((-6.9 * (t - 0.03)) / tail) : 0;
      return v * (hands + room);
    }),
    tone,
    0.9,
  );
};

// ---- the kits ----
// Laptops and phones play almost nothing below 150 Hz, so every kick also has a knock that they can.

const kits = {
  lofi: () => {
    const thump = fall(trim(pitch(readWav("kickmic_kick_snoff_vl4_rr1"), 0.84)), 0.42, 0.015);
    const wood = fall(low(high(trim(pitch(readWav("lofi_kick_snoff_vl4_rr1"), 0.92)), 110), 2400), 0.2);
    const stick = fall(trim(readWav("snaremic_snare_crossstick_vl14")), 0.3);
    const wires = fall(high(trim(readWav("lofi_snare_center_vl16")), 200), 0.3);
    return {
      kick: cut(low(drive(mix(level(thump, 0.8), level(wood, 0.8)), 1.8), 3600), 0.32),
      snare: cut(low(drive(mix(level(stick, 0.85), level(wires, 0.6)), 1.4), 6500), 0.26),
      hat: cut(low(fall(high(trim(readWav("lofi_hh_closed_vl3_rr1")), 700), 0.16), 9000), 0.13),
      openhat: cut(low(fall(high(trim(readWav("lofi_hh_half_vl2_rr1")), 800), 0.7), 9000), 0.32),
    };
  },
  boombap: () => {
    const thump = fall(trim(pitch(readWav("kickmic_kick_snoff_vl4_rr2"), 0.76)), 0.32, 0.02);
    const smack = fall(low(high(trim(readWav("lofi_kick_snoff_vl4_rr2")), 130), 5000), 0.16);
    const crack = fall(trim(pitch(readWav("lofi_snare_center_vl34"), 0.95)), 0.34);
    const body = fall(trim(pitch(readWav("snaremic_snare_center_vl34"), 0.92)), 0.3);
    return {
      kick: cut(low(sampler(drive(mix(level(thump, 0.8), level(smack, 1)), 2.6)), 6500), 0.28),
      snare: cut(low(sampler(drive(mix(level(crack, 0.8), level(body, 0.85)), 2.2)), 9500), 0.3),
      hat: cut(sampler(fall(high(trim(readWav("oh_hh_closed_vl3_rr1")), 1500), 0.2)), 0.14),
      openhat: cut(sampler(fall(high(trim(readWav("oh_hh_half_vl3_rr1")), 1200), 0.8)), 0.34),
    };
  },
  trap: () => {
    const click = fall(low(high(noise(0.02, 3), 1200), 7000), 0.016);
    const hit = level(band(noise(0.3, 11), 2300, 0.5).map((v, i) => v * Math.exp((-6.9 * i) / RATE / 0.2)), 0.5);
    const ring = (seconds) => low(mix(level(band(metal(seconds), 7600, 1.1), 0.8), level(band(noise(seconds, 21), 9000, 0.7), 0.5)), 14000);
    return {
      kick: cut(drive(mix(fall(sweep(0.3, 420, 52, 0.02), 0.36, 0.02), level(click, 0.3)), 2.6), 0.26),
      snare: cut(drive(mix(level(clap(0.36, 5, 0.34, 1350), 0.9), hit, gain(fall(sweep(0.12, 300, 190, 0.012), 0.13), 0.5)), 1.5), 0.34),
      hat: cut(high(fall(ring(0.09), 0.085), 5200), 0.075),
      openhat: cut(high(fall(ring(0.4), 0.5), 5000), 0.34),
    };
  },
  house: () => {
    const round = (p) => Math.tanh(1.9 * Math.sin(p)) / Math.tanh(1.9);
    const click = fall(low(high(noise(0.014, 8), 900), 6500), 0.013);
    const ring = (seconds) => low(mix(level(band(metal(seconds, 1.2), 8200, 0.9), 0.6), level(band(noise(seconds, 31), 9500, 0.6), 0.6)), 15000);
    return {
      kick: cut(drive(mix(fall(sweep(0.4, 340, 50, 0.026, round), 0.5, 0.04), level(click, 0.5)), 1.7), 0.34),
      snare: cut(high(clap(0.4, 17, 0.42, 1080), 420), 0.36),
      hat: cut(high(fall(ring(0.08), 0.085), 6000), 0.07),
      openhat: cut(high(fall(ring(0.4), 0.46), 5600), 0.3),
    };
  },
};

const out = join(import.meta.dirname, "../public/kits");
for (const [name, build] of Object.entries(kits)) {
  mkdirSync(join(out, name), { recursive: true });
  for (const [kind, sound] of Object.entries(build())) writeWav(join(out, name, `${kind}.wav`), level(sound, 0.95));
}
