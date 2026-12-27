import { describe, expect, it } from "vitest";
import { analyze } from "./analyze";
import { arrange, fitTempo } from "./arrange";
import { mulberry32 } from "./dsp";
import { EXAMPLE } from "./fixtures/example";
import { recording } from "./fixtures/recording";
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

  it("hears nothing in hiss, however loud", () => {
    const r = mulberry32(3);
    const hiss = Float32Array.from({ length: SR * 3 }, () => (r() - 0.5) * 0.3);
    expect(analyze(hiss, SR).heard).toBeUndefined();
  });

  it("returns an empty analysis for silence", () => {
    const a = analyze(buffer(3), SR);
    expect(a.drums).toHaveLength(0);
    expect(a.melody).toHaveLength(0);
  });
});

describe("analyze: how people really hum", () => {
  /** A voice: slow starts, slides between notes, vibrato, breath noise, off standard tuning. */
  function voice(x: Float32Array, at: number, notes: { midi: number; seconds: number }[], detune = 0) {
    const r = mulberry32(3);
    let phase = 0;
    let midi = notes[0].midi - 1.5; // People scoop up to the first note.
    let t = 0;
    const total = notes.reduce((s, n) => s + n.seconds, 0);
    for (const n of notes) {
      const count = Math.round(n.seconds * SR);
      for (let i = 0; i < count; i++) {
        midi += (n.midi - midi) * (1 - Math.exp(-1 / (0.02 * SR)));
        const f = 440 * 2 ** ((midi + detune + 0.18 * Math.sin(2 * Math.PI * 5.5 * t) - 69) / 12);
        phase += (2 * Math.PI * f) / SR;
        // Every note swells and sags a little, the way a syllable does.
        const swell = 0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, i / count));
        const env = Math.min(1, t / 0.05, (total - t) / 0.08) * swell;
        const j = Math.round(at * SR) + Math.round(t * SR);
        if (j < x.length) {
          x[j] +=
            0.3 * env * (Math.sin(phase) + 0.6 * Math.sin(2 * phase) + 0.35 * Math.sin(3 * phase) + 0.2 * Math.sin(5 * phase)) +
            0.012 * env * (r() - 0.5);
        }
        t += 1 / SR;
      }
    }
  }
  const beat = 60 / 88;
  const TUNE = [57, 60, 62, 64, 62, 60, 59, 57].map((midi) => ({ midi, seconds: beat }));

  it("hears no drums in a melody, even without a pause for breath", () => {
    const x = buffer(6.2);
    voice(x, 0.3, TUNE);
    const a = analyze(x, SR);
    expect(a.drums).toHaveLength(0);
    expect(a.melody.length).toBeGreaterThanOrEqual(7);
    expect(a.melody.length).toBeLessThanOrEqual(9);
  });

  it("hears no drums in the rumble of a fan behind a hum", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const x = buffer(6.2);
      voice(x, 0.3, TUNE);
      const r = mulberry32(seed);
      const slow = 1 - Math.exp((-2 * Math.PI * 110) / SR);
      let once = 0;
      let twice = 0;
      for (let i = 0; i < x.length; i++) {
        once += slow * (r() - 0.5 - once);
        twice += slow * (once - twice);
        x[i] += twice * 4;
      }
      expect(analyze(x, SR).heard?.hits).toHaveLength(0);
    }
  });

  it("reads the same tune from someone singing between the piano keys", () => {
    for (const detune of [-0.45, -0.3, 0.3, 0.45]) {
      const x = buffer(6.2);
      voice(x, 0.3, TUNE, detune);
      const heard = analyze(x, SR).melody.map((n) => n.midi);
      const steps = heard.slice(1).map((m, i) => m - heard[i]);
      expect(steps).toEqual([3, 2, 2, -2, -2, -1, -2]);
    }
  });

  it("splits a repeated note where the voice dips", () => {
    const x = buffer(4);
    for (let i = 0; i < 4; i++) addHum(x, 0.3 + i * 0.5, 0.46, 60);
    expect(analyze(x, SR).heard?.notes).toHaveLength(4);
  });

  it("keeps taps and tune apart when someone does both", () => {
    const x = buffer(6.2);
    voice(x, 0.3, TUNE);
    const at = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => 0.3 + i * beat);
    at.forEach((t, i) => addDrum(x, t, i % 2 ? "snare" : "kick", 0.9));
    const a = analyze(x, SR);
    expect(a.heard?.hits.length).toBeGreaterThanOrEqual(7);
    expect(a.heard?.hits.length).toBeLessThanOrEqual(9);
    expect(a.melody.length).toBeGreaterThanOrEqual(5);
  });

  it("reports when each tap really happened", () => {
    const x = buffer(4);
    const at = [0.31, 0.82, 1.29, 1.81, 2.3, 2.79];
    at.forEach((t, i) => addDrum(x, t, i % 2 ? "snare" : "kick"));
    const heard = analyze(x, SR).heard!.hits.map((h) => h.time);
    expect(heard).toHaveLength(at.length);
    heard.forEach((t, i) => expect(Math.abs(t - at[i])).toBeLessThan(0.012));
  });

  it("counts a bouncing hit once", () => {
    const x = buffer(4.5);
    for (let i = 0; i < 8; i++) {
      addDrum(x, 0.3 + i * 0.5, i % 2 ? "snare" : "kick");
      addDrum(x, 0.335 + i * 0.5, "hat", 0.4);
    }
    expect(analyze(x, SR).heard?.hits).toHaveLength(8);
  });

  it("counts a snare that goes pf-t once, and still reads the tempo", () => {
    const x = buffer(7.6);
    const beat = 60 / 70;
    for (let i = 0; i < 8; i++) {
      addDrum(x, 0.3 + i * beat, i % 2 ? "snare" : "kick");
      if (i % 2) addDrum(x, 0.3 + i * beat + 0.1, "snare", 0.3);
    }
    const a = analyze(x, SR);
    expect(a.heard?.hits).toHaveLength(8);
    expect(Math.abs(a.bpm - 70)).toBeLessThanOrEqual(1);
  });

  it("keeps two quick taps apart", () => {
    const x = buffer(5);
    const s16 = 60 / 120 / 4;
    const steps = [0, 4, 5, 8, 12, 13, 16, 20, 21, 24, 28, 29];
    for (const step of steps) addDrum(x, 0.3 + step * s16, step % 8 === 4 ? "snare" : "kick", step % 4 ? 0.4 : 0.8);
    const a = analyze(x, SR);
    expect(a.bpm).toBe(120);
    expect(a.drums.filter((d) => d.step < 32).map((d) => d.step)).toEqual(steps);
  });
});

describe("analyze: a real recording", () => {
  const { samples, rate } = recording();
  const a = analyze(samples, rate);

  it("finds the tempo and every knock and snap", () => {
    expect(a.bpm).toBe(81);
    expect(a.bars).toBe(2);
    expect(a.drums.map((d) => `${d.step} ${d.kind}`)).toEqual([
      "0 kick", "4 snare", "7 kick", "10 kick", "12 snare",
      "16 kick", "20 snare", "23 kick", "26 kick", "28 snare",
    ]);
  });

  it("hears the same thing through a headset microphone", () => {
    const thin = Float32Array.from({ length: Math.floor((samples.length * 16000) / rate) }, (_, i) => {
      const at = (i * rate) / 16000;
      const k = Math.floor(at);
      return samples[k] * (1 - (at - k)) + (samples[k + 1] ?? 0) * (at - k);
    });
    const b = analyze(thin, 16000);
    expect(b.bpm).toBe(81);
    expect(b.drums.map((d) => d.step)).toEqual(a.drums.map((d) => d.step));
    const same = a.melody.filter((n) => b.melody.some((m) => m.step === n.step && m.midi === n.midi));
    expect(same.length).toBeGreaterThanOrEqual(a.melody.length - 1);
  });

  it("reads the tune", () => {
    expect(a.melody.map((n) => [n.step, n.midi])).toEqual([
      [0, 53], [2, 58], [4, 62], [6, 65], [8, 70], [10, 65], [12, 58],
      [14, 63], [19, 60], [24, 67], [26, 72], [28, 67], [30, 62],
    ]);
  });
});

describe("analyze: making a loop", () => {
  const s16 = 60 / 96 / 4;
  const play = (steps: [number, DrumKind][], lead = 0.3) => {
    const x = buffer(lead + (Math.max(...steps.map(([s]) => s)) + 6) * s16);
    for (const [s, k] of steps) addDrum(x, lead + s * s16, k);
    return analyze(x, SR);
  };
  const BAR: [number, DrumKind][] = [[0, "kick"], [4, "snare"], [6, "kick"], [8, "kick"], [12, "snare"]];
  const bars = (n: number) => Array.from({ length: n }, (_, b) => BAR.map(([s, k]) => [s + b * 16, k] as [number, DrumKind])).flat();

  it("doesn't let the closing hit add an empty bar", () => {
    const a = play([...bars(2), [32, "kick"]]);
    expect(a.bars).toBe(2);
    expect(Math.max(...a.drums.map((d) => d.step))).toBeLessThan(32);
  });

  it("fills the hole after three bars", () => {
    const a = play(bars(3));
    expect(a.bars).toBe(4);
    const inBar = (b: number) => a.drums.filter((d) => Math.floor(d.step / 16) === b).map((d) => d.step % 16);
    expect(inBar(3)).toEqual(inBar(1));
  });

  it("plays a pickup from the end of the loop", () => {
    const a = play([[-1, "kick"], ...bars(2)], 0.5);
    expect(a.drums.some((d) => d.step === 0 && d.kind === "kick")).toBe(true);
    expect(a.drums.some((d) => d.step === 31)).toBe(true);
  });

  it("marks what the user played", () => {
    const a = play(bars(2));
    expect(a.drums.every((d) => d.yours)).toBe(true);
    const song = arrange(a, "lofi");
    expect(song.drums.some((d) => d.yours)).toBe(true);
    expect(song.drums.some((d) => !d.yours)).toBe(true);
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
