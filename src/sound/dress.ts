import { highpass } from "../engine/dsp";
import { centroid } from "./cut";
import { stretchTape } from "./resample";
import { LowPass, noise, RATE } from "./synth";

/** The part a tap plays: itself, or a drum that has to hold a beat up alone. */
export type Wear = "plain" | "kick" | "snare" | "hat";

/**
 * Dresses a tap for its part, using nothing but the tap. A knock on a desk has no low end and is
 * over in a blink, so on its own it can't be a kick. It can set a drum ringing, though.
 */
export function dress(x: Float32Array, as: Wear): Float32Array {
  switch (as) {
    case "plain":
      return level(x, 0.26, 2);
    case "kick":
      return level(mix([shell(x, 50, 70, 0.1, 0.42), 1], [highpass(x, RATE, 130), 0.42]), 0.4, 2.2);
    case "snare":
      return level(
        mix(
          [x, 1],
          // The same tap twice more, a hair later and lower, like several hands at once.
          [late(stretchTape(x, 0.94), 0.009), 0.6],
          [late(stretchTape(x, 0.88), 0.019), 0.45],
          [shell(x, 185, 60, 0.032, 0.16), 0.4],
          [spray(x, 0.15), 0.42],
        ),
        0.3,
        2.6,
      );
    case "hat": {
      const speed = Math.min(3, Math.max(1, 8500 / Math.max(1500, centroid(x))));
      const thin = highpass(highpass(stretchTape(x, speed), RATE, 4800), RATE, 4800);
      return level(thin.slice(0, Math.round(0.09 * RATE)).map((v, i) => v * Math.exp(-i / (0.022 * RATE))), 0.2, 3);
    }
  }
}

/** A drum with this note, set ringing by the tap. The pitch falls as it settles. */
function shell(x: Float32Array, note: number, bend: number, ring: number, seconds: number): Float32Array {
  const n = Math.round(seconds * RATE);
  const out = new Float32Array(n);
  const push = new LowPass(260, 0.6);
  const keep = Math.exp(-1 / (ring * RATE));
  let a = 0;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE;
    const w = (2 * Math.PI * (note + bend * Math.exp(-t / 0.03))) / RATE;
    // Only the strength of the tap drives it, so any sound will do.
    const e = push.next(Math.abs(x[i] ?? 0));
    const c = Math.cos(w);
    const s = Math.sin(w);
    [a, b] = [(a * c - b * s) * keep + e, (a * s + b * c) * keep];
    out[i] = b * Math.min(1, (n - i) / (0.06 * RATE));
  }
  return out;
}

/** A short burst of tiny copies of the tap, close enough together to hear as one long noise. */
function spray(x: Float32Array, seconds: number): Float32Array {
  const r = noise(17);
  const bright = highpass(x, RATE, 500).slice(0, Math.round(0.05 * RATE));
  const out = new Float32Array(Math.round(seconds * RATE) + bright.length);
  for (let t = 0.003; t < seconds; t += 0.0004 + 0.0007 * ((r() + 1) / 2)) {
    const at = Math.round(t * RATE);
    const g = (r() > 0 ? 1 : -1) * Math.exp(-t / 0.045);
    for (let i = 0; i < bright.length; i++) out[at + i] += bright[i] * g;
  }
  return out;
}

const late = (x: Float32Array, seconds: number): Float32Array => {
  const out = new Float32Array(x.length + Math.round(seconds * RATE));
  out.set(x, out.length - x.length);
  return out;
};

/** Adds sounds up, each brought to the same peak first and then to its share. */
function mix(...parts: [Float32Array, number][]): Float32Array {
  const out = new Float32Array(Math.max(...parts.map(([p]) => p.length)));
  for (const [p, share] of parts) {
    let top = 1e-9;
    for (const v of p) top = Math.max(top, Math.abs(v));
    for (let i = 0; i < p.length; i++) out[i] += (p[i] / top) * share;
  }
  return out;
}

/**
 * Brings the loudest moment to the same strength for every tap, however hard it was hit. Peaks
 * that would stick out are rounded off, `squash` times over at most.
 */
function level(x: Float32Array, strength: number, squash: number): Float32Array {
  const width = Math.round(0.025 * RATE);
  let sum = 0;
  let most = 0;
  let top = 1e-9;
  for (let i = 0; i < x.length + width; i++) {
    sum += (x[i] ?? 0) ** 2 - (x[i - width] ?? 0) ** 2;
    most = Math.max(most, sum);
    top = Math.max(top, Math.abs(x[i] ?? 0));
  }
  const gain = Math.min(strength / Math.sqrt(most / width + 1e-12), squash / top);
  return x.map((v) => 0.95 * Math.tanh((v * gain) / 0.95));
}
