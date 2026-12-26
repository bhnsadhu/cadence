/** Building blocks for the instruments. Everything is plain arithmetic, so it can be tested. */

/** Every sound is made at this rate. The browser converts it to whatever the speakers use. */
export const RATE = 44100;

export interface Sound {
  left: Float32Array;
  right: Float32Array;
}

export function silence(seconds: number): Sound {
  const n = Math.max(1, Math.ceil(seconds * RATE));
  return { left: new Float32Array(n), right: new Float32Array(n) };
}

export const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

const TABLE = 8192;
const SINE = Float32Array.from({ length: TABLE + 1 }, (_, i) => Math.sin((2 * Math.PI * i) / TABLE));

/** Sine of a phase counted in turns. */
export function sine(turns: number): number {
  const x = (turns - Math.floor(turns)) * TABLE;
  const i = x | 0;
  return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i);
}

/** A sawtooth without the harsh overtones a naive one has. `t` is the phase, `dt` its step. */
export function saw(t: number, dt: number): number {
  let y = 2 * t - 1;
  if (t < dt) {
    const x = t / dt;
    y -= x + x - x * x - 1;
  } else if (t > 1 - dt) {
    const x = (t - 1) / dt;
    y -= x * x + x + x + 1;
  }
  return y;
}

/** Low-pass filter that stays smooth while its cutoff moves. */
export class LowPass {
  private a = 0;
  private b = 0;
  private g1 = 0;
  private g2 = 0;
  private g3 = 0;

  constructor(cutoff: number, resonance = 0.7) {
    this.tune(cutoff, resonance);
  }

  tune(cutoff: number, resonance = 0.7) {
    const g = Math.tan(Math.PI * Math.min(0.45, cutoff / RATE));
    this.g1 = 1 / (1 + g * (g + 1 / resonance));
    this.g2 = g * this.g1;
    this.g3 = g * this.g2;
  }

  next(x: number): number {
    const v3 = x - this.b;
    const v1 = this.g1 * this.a + this.g2 * v3;
    const v2 = this.b + this.g2 * this.a + this.g3 * v3;
    this.a = 2 * v1 - this.a;
    this.b = 2 * v2 - this.b;
    return v2;
  }
}

/** Deterministic noise, so the same note always sounds the same. */
export function noise(seed: number): () => number {
  let a = (seed * 2654435761) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/** Opens in `attack` seconds, then closes in about `release` seconds once `gate` has passed. */
export function gated(t: number, gate: number, attack: number, release: number): number {
  const open = t < attack ? t / attack : 1;
  return t < gate ? open : open * Math.exp((-4.6 * (t - gate)) / release);
}
