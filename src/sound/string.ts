import { hz, RATE } from "./synth";
import type { SungNote } from "./voice";

/** A string set ringing by a tap. The tap decides what it sounds like, the string which note it is. */
export function pluck(tap: Float32Array, midi: number, seconds: number, bright = 0.72): Float32Array {
  const n = Math.max(1, Math.ceil(seconds * RATE));
  const out = new Float32Array(n);
  const f = hz(midi);
  // The filter in the loop holds the wave back a little, so the string is made that much shorter.
  const period = RATE / f - (1 - bright) / Math.max(0.05, bright);
  const line = new Float32Array(Math.ceil(period) + 3);
  const lasts = Math.min(2.6, 0.7 + 140 / f);
  const keep = 10 ** ((-3 * period) / (RATE * lasts));
  const strike = Math.min(tap.length, Math.round(0.03 * RATE));
  const whole = Math.floor(period);
  const part = period - whole;
  let w = 0;
  let dull = 0;
  let dc = 0;
  for (let i = 0; i < n; i++) {
    const at = (k: number) => line[(w - k + line.length * 2) % line.length];
    const back = at(whole) * (1 - part) + at(whole + 1) * part;
    dull += (back - dull) * bright;
    const hit = i < strike ? tap[i] * (0.5 + 0.5 * Math.cos((Math.PI * i) / strike)) : 0;
    const v = hit + dull * keep;
    line[w] = v;
    w = (w + 1) % line.length;
    dc += (v - dc) * 0.002;
    out[i] = (v - dc) * Math.min(1, (n - i) / (0.03 * RATE));
  }
  return even(out);
}

/** Every string equally strong, whatever hit it. */
function even(x: Float32Array): Float32Array {
  const from = Math.round(0.02 * RATE);
  const to = Math.min(x.length, Math.round(0.2 * RATE));
  let sum = 1e-12;
  for (let i = from; i < to; i++) sum += x[i] ** 2;
  const g = 0.2 / Math.sqrt(sum / Math.max(1, to - from));
  return x.map((v) => 0.9 * Math.tanh((v * g) / 0.9));
}

/** A tune, one pluck per note. */
export function pluckTune(tap: Float32Array, notes: SungNote[], seconds: number): Float32Array {
  const out = new Float32Array(Math.max(1, Math.ceil(seconds * RATE)));
  for (const n of notes) {
    const one = pluck(tap, n.midi, Math.min(n.seconds + 0.25, seconds - n.start));
    const from = Math.round(n.start * RATE);
    for (let i = 0; i < one.length && from + i < out.length; i++) out[from + i] += one[i] * n.velocity;
  }
  return out;
}
