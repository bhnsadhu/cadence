import { describe, expect, it } from "vitest";
import { mulberry32 } from "./dsp";
import { findTrim, peaks, profileSound } from "./sound";

const SR = 44100;

function silence(seconds: number): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  const r = mulberry32(3);
  for (let i = 0; i < x.length; i++) x[i] = (r() - 0.5) * 0.001;
  return x;
}

function kick(): Float32Array {
  const x = silence(0.6);
  const at = Math.round(0.1 * SR);
  for (let i = 0; i < 0.3 * SR; i++) {
    const t = i / SR;
    const f = 50 + 90 * Math.exp(-t * 30);
    x[at + i] += Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 14) * 0.8;
  }
  return x;
}

function hat(): Float32Array {
  const x = silence(0.4);
  const r = mulberry32(11);
  const at = Math.round(0.1 * SR);
  let p = 0;
  let p2 = 0;
  for (let i = 0; i < 0.05 * SR; i++) {
    const n = r() * 2 - 1;
    // Twice-differenced noise sits mostly in the top octaves.
    const s = n - 2 * p + p2;
    p2 = p;
    p = n;
    x[at + i] += s * 0.25 * Math.exp((-i / SR) * 60);
  }
  return x;
}

function hum(midi: number): Float32Array {
  const x = silence(1.2);
  const f = 440 * 2 ** ((midi - 69) / 12);
  const at = Math.round(0.1 * SR);
  for (let i = 0; i < 0.9 * SR; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.03) * Math.min(1, (0.9 - t) / 0.05);
    x[at + i] += (Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t)) * 0.5 * env;
  }
  return x;
}

describe("profileSound", () => {
  it("hears a low thump as a kick", () => {
    const x = kick();
    const { start, end } = findTrim(x, SR);
    expect(profileSound(x.subarray(start, end), SR).guess).toBe("kick");
  });

  it("hears a short bright tick as a hat", () => {
    const x = hat();
    const { start, end } = findTrim(x, SR);
    expect(profileSound(x.subarray(start, end), SR).guess).toBe("hat");
  });

  it("hears a held hum as a tone with its pitch", () => {
    const x = hum(57);
    const { start, end } = findTrim(x, SR);
    const p = profileSound(x.subarray(start, end), SR);
    expect(p.guess).toBe("tonal");
    expect(p.rootMidi).toBe(57);
  });
});

describe("findTrim", () => {
  it("cuts the silence before and after a hit", () => {
    const x = kick();
    const { start, end } = findTrim(x, SR);
    expect(start).toBeGreaterThan(0.05 * SR);
    expect(start).toBeLessThan(0.1 * SR);
    expect(end).toBeLessThan(x.length);
    expect(end).toBeGreaterThan(0.2 * SR);
  });
});

describe("peaks", () => {
  it("gives one value per bar, scaled to the loudest", () => {
    const p = peaks(kick(), 40);
    expect(p).toHaveLength(40);
    expect(Math.max(...p)).toBeCloseTo(1, 5);
  });
});
