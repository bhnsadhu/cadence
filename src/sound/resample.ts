import { RATE } from "./synth";

/** Converts a recording to the rate every sound here is made at. */
export function toRate(x: Float32Array, from: number): Float32Array {
  return from === RATE ? x : stretchTape(x, from / RATE);
}

/**
 * Plays a recording at another speed, like tape: below 1 is slower and lower.
 * Reads between the samples with a windowed sinc, so nothing folds back as noise.
 */
export function stretchTape(x: Float32Array, speed: number): Float32Array {
  const out = new Float32Array(Math.floor(x.length / speed));
  const band = Math.min(1, 1 / speed);
  const reach = Math.ceil(12 / band);
  for (let i = 0; i < out.length; i++) {
    const at = i * speed;
    const near = Math.floor(at);
    let sum = 0;
    for (let j = Math.max(0, near - reach + 1); j <= Math.min(x.length - 1, near + reach); j++) {
      const d = at - j;
      const angle = Math.PI * d * band;
      const sinc = Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle;
      sum += x[j] * sinc * (0.5 + 0.5 * Math.cos((Math.PI * d) / reach));
    }
    out[i] = sum * band;
  }
  return out;
}
