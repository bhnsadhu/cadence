import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { arrange, fitTempo } from "./arrange";
import { mulberry32 } from "./dsp";
import { EXAMPLE } from "./example";
import { STYLES, STYLE_ORDER } from "./styles";
import { detectKey, scalePitchClasses, snapToKey } from "./theory";
import type { DrumKind } from "./types";

const SR = 44100;

function buffer(seconds: number): Float32Array {
  const x = new Float32Array(Math.round(seconds * SR));
  // A little room noise, like a real mic.
  const r = mulberry32(7);
  for (let i = 0; i < x.length; i++) x[i] = (r() - 0.5) * 0.002;
  return x;
}

/** Synthetic drum sounds that differ the way a thud, a clap and a click do. */
function addDrum(x: Float32Array, at: number, kind: DrumKind, gain = 0.8) {
  const r = mulberry32(Math.round(at * 1000) + kind.length);
  const start = Math.round(at * SR);
  const len = Math.round((kind === "kick" ? 0.18 : kind === "snare" ? 0.14 : 0.05) * SR);
  let prev = 0;
  let prev2 = 0;
  for (let i = 0; i < len && start + i < x.length; i++) {
    const t = i / SR;
    let s: number;
    if (kind === "kick") {
      const f = 50 + 90 * Math.exp(-t * 30);
      s = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 18);
    } else if (kind === "snare") {
      // Low-passed noise plus a body tone: energy centred in the low kHz like a real snare or clap.
      const n = r() * 2 - 1;
      prev = prev + 0.3 * (n - prev);
      s = (prev * 1.6 + 0.5 * Math.sin(2 * Math.PI * 190 * t)) * Math.exp(-t * 28);
    } else {
      // Twice-differenced noise: mostly high frequencies.
      const n = r() * 2 - 1;
      const hp = n - 2 * prev + prev2;
      prev2 = prev;
      prev = n;
      s = hp * 0.35 * Math.exp(-t * 80);
    }
    x[start + i] += s * gain;
  }
}

function addHum(x: Float32Array, at: number, dur: number, midi: number, gain = 0.4) {
  const f = 440 * 2 ** ((midi - 69) / 12);
  const start = Math.round(at * SR);
  const len = Math.round(dur * SR);
  for (let i = 0; i < len && start + i < x.length; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.03, (dur - t) / 0.04);
    const vib = 1 + 0.004 * Math.sin(2 * Math.PI * 5 * t);
    const ph = 2 * Math.PI * f * vib * t;
    x[start + i] += gain * env * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph));
  }
}

describe("analyze: drums", () => {
  it("reads tempo and kick/snare/hat from distinct sounds", () => {
    const bpm = 100;
    const s16 = 60 / bpm / 4;
    const x = buffer(5.5);
    const lead = 0.3;
    const pattern: [number, DrumKind][] = [];
    for (let bar = 0; bar < 2; bar++) {
      const b = bar * 16;
      pattern.push([b + 0, "kick"], [b + 4, "snare"], [b + 8, "kick"], [b + 10, "kick"], [b + 12, "snare"]);
      for (const h of [2, 6, 14]) pattern.push([b + h, "hat"]);
    }
    for (const [step, kind] of pattern) addDrum(x, lead + step * s16, kind);

    const a = analyze(x, SR);
    expect(Math.abs(a.bpm - bpm)).toBeLessThanOrEqual(3);
    expect(a.bars).toBe(2);
    let correct = 0;
    for (const [step, kind] of pattern) {
      if (a.drums.some((d) => d.step === step && d.kind === kind)) correct++;
    }
    expect(correct / pattern.length).toBeGreaterThanOrEqual(0.85);
  });

  it("maps identical taps onto a beat by position", () => {
    const bpm = 90;
    const s16 = 60 / bpm / 4;
    const x = buffer(6);
    // Same sound every time, like knocking one spot on a desk.
    for (const step of [0, 4, 8, 12, 16, 20, 24, 28]) addDrum(x, 0.25 + step * s16, "snare");
    const a = analyze(x, SR);
    const kinds = new Set(a.drums.map((d) => d.kind));
    expect(kinds.has("kick")).toBe(true);
    expect(kinds.has("snare")).toBe(true);
    expect(a.drums.find((d) => d.step === 0)?.kind).toBe("kick");
  });
});

describe("analyze: humming", () => {
  it("turns a hummed line into in-key notes", () => {
    const bpm = 90;
    const beat = 60 / bpm;
    const x = buffer(6.5);
    const line = [57, 60, 64, 62, 60, 59, 57, 57]; // A3 C4 E4 D4 C4 B3 A3 A3
    line.forEach((m, i) => addHum(x, 0.3 + i * beat, beat * 0.85, m + 0.2));

    const a = analyze(x, SR);
    expect(a.melody.length).toBeGreaterThanOrEqual(6);
    expect(a.key).not.toBeNull();
    const pcs = scalePitchClasses(a.key!);
    for (const n of a.melody) expect(pcs).toContain(n.midi % 12);
    // Same pitch classes in the same order (octave may move).
    const heard = a.melody.map((n) => n.midi % 12);
    const expected = line.map((m) => m % 12);
    let match = 0;
    for (let i = 0; i < Math.min(heard.length, expected.length); i++) if (heard[i] === expected[i]) match++;
    expect(match / expected.length).toBeGreaterThanOrEqual(0.75);
    // Notes land on quarter notes.
    expect(a.melody.filter((n) => n.step % 4 === 0).length / a.melody.length).toBeGreaterThanOrEqual(0.75);
  });

  it("returns an empty analysis for silence", () => {
    const a = analyze(buffer(3), SR);
    expect(a.drums).toHaveLength(0);
    expect(a.melody).toHaveLength(0);
  });
});

describe("analyze: mixed and tempos", () => {
  for (const bpm of [72, 95, 120, 140]) {
    it(`reads a kick-snare groove at ${bpm} BPM`, () => {
      const s16 = 60 / bpm / 4;
      const x = buffer(0.4 + 32 * s16 + 0.5);
      for (let bar = 0; bar < 2; bar++) {
        for (const [s, k] of [[0, "kick"], [4, "snare"], [8, "kick"], [12, "snare"]] as [number, DrumKind][]) {
          addDrum(x, 0.3 + (bar * 16 + s) * s16, k);
        }
      }
      const a = analyze(x, SR);
      // Half or double time reads the same groove, just on a different grid.
      const ratio = a.bpm / bpm;
      const ok = [0.5, 1, 2].some((r) => Math.abs(ratio - r) < 0.04);
      expect(ok).toBe(true);
      expect(a.drums.filter((d) => d.kind === "kick").length).toBeGreaterThanOrEqual(4);
    });
  }

  it("separates taps from humming in one take", () => {
    const bpm = 96;
    const s16 = 60 / bpm / 4;
    const x = buffer(6);
    for (let bar = 0; bar < 2; bar++) {
      addDrum(x, 0.3 + (bar * 16) * s16, "kick", 0.9);
      addDrum(x, 0.3 + (bar * 16 + 8) * s16, "kick", 0.9);
      addDrum(x, 0.3 + (bar * 16 + 4) * s16, "hat", 0.9);
      addDrum(x, 0.3 + (bar * 16 + 12) * s16, "hat", 0.9);
    }
    [62, 65, 69, 67].forEach((m, i) => addHum(x, 0.3 + i * 8 * s16 + 0.02, 6 * s16, m, 0.25));
    const a = analyze(x, SR);
    expect(a.melody.length).toBeGreaterThanOrEqual(3);
    expect(a.drums.filter((d) => d.kind === "kick").length).toBeGreaterThanOrEqual(3);
  });

  it("repeats a one-bar idea to fill the loop", () => {
    const bpm = 100;
    const s16 = 60 / bpm / 4;
    const x = buffer(3);
    for (const [s, k] of [[0, "kick"], [4, "snare"], [8, "kick"], [12, "snare"]] as [number, DrumKind][]) {
      addDrum(x, 0.3 + s * s16, k);
    }
    const a = analyze(x, SR);
    expect(a.bars).toBe(2);
    expect(a.drums.some((d) => d.step >= 16)).toBe(true);
  });
});

describe("theory", () => {
  it("finds A minor / C major for an A minor line", () => {
    const k = detectKey([57, 60, 64, 62, 60, 59, 57, 69].map((midi) => ({ midi, length: 1 })));
    expect(k).not.toBeNull();
    const ok = (k!.tonic === 9 && k!.mode === "minor") || (k!.tonic === 0 && k!.mode === "major");
    expect(ok).toBe(true);
  });

  it("snaps off-key notes to the nearest scale tone", () => {
    expect(snapToKey(61, { tonic: 0, mode: "major" }) % 12).toSatisfy((pc: number) => pc === 0 || pc === 2);
    expect(snapToKey(64.3, { tonic: 0, mode: "major" })).toBe(64);
  });
});

describe("arrange", () => {
  for (const id of STYLE_ORDER) {
    it(`builds a complete ${id} beat`, () => {
      const song = arrange(EXAMPLE, id);
      const total = song.bars * 16;
      expect(song.drums.length).toBeGreaterThan(8);
      expect(song.chords.length).toBeGreaterThanOrEqual(song.bars);
      expect(song.bass.length).toBeGreaterThanOrEqual(song.bars);
      for (const e of [...song.drums, ...song.bass, ...song.chords, ...song.melody]) {
        expect(e.step).toBeGreaterThanOrEqual(0);
        expect(e.step).toBeLessThan(total);
      }
      // Chords stay in key.
      const pcs = scalePitchClasses(song.key);
      for (const c of song.chords) for (const m of c.midis) expect(pcs).toContain(m % 12);
      expect(song.bpm).toBeGreaterThanOrEqual(STYLES[id].bpmRange[0] - 25);
    });
  }

  it("picks a first chord that contains the opening melody note", () => {
    const song = arrange(EXAMPLE, "lofi");
    const first = song.chords[0];
    const tones = [first.root, ...first.midis.map((m) => m % 12)];
    expect(tones).toContain(EXAMPLE.melody[0].midi % 12);
  });

  it("doubles a slow recording for house, keeping the rhythm's timing", () => {
    const fitted = fitTempo({ ...EXAMPLE, bpm: 62 }, STYLES.house);
    expect(fitted.bpm).toBe(124);
    expect(fitted.bars).toBe(4);
    expect(fitted.drums[1].step).toBe(EXAMPLE.drums[1].step * 2);
  });

  it("is deterministic", () => {
    expect(arrange(EXAMPLE, "trap")).toEqual(arrange(EXAMPLE, "trap"));
  });

  it("works with no recording content", () => {
    const song = arrange({ bpm: 90, bars: 2, drums: [], melody: [], key: null }, "boombap");
    expect(song.drums.length).toBeGreaterThan(0);
    expect(song.chords.length).toBeGreaterThan(0);
  });
});
