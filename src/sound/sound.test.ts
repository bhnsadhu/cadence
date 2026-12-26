import { describe, expect, it } from "vitest";
import { analyze } from "../engine/analyze";
import { recording } from "../engine/fixtures/recording";
import { trackPitch } from "../engine/pitch";
import { cutSounds } from "./cut";
import { dress, type Wear } from "./dress";
import { Live } from "./live";
import { stretchTape, toRate } from "./resample";
import { pluck } from "./string";
import { RATE } from "./synth";

const { samples, rate } = recording();
const heard = analyze(samples, rate).heard!;
const cut = cutSounds(toRate(samples, rate), heard);
const top = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe("a tap", () => {
  it("is cut out clean, from its start until it has rung out", () => {
    expect(Object.keys(cut).sort()).toEqual(["kick", "snare"]);
    for (const { samples: x } of [cut.kick!, cut.snare!]) {
      const loudest = x.findIndex((v) => Math.abs(v) === top(x));
      expect(loudest / RATE).toBeLessThan(0.03);
      expect(x.length / RATE).toBeGreaterThan(0.06);
      expect(Math.abs(x[0])).toBeLessThan(0.01);
      expect(Math.abs(x.at(-1)!)).toBeLessThan(0.01);
    }
    // A snap of the fingers is far brighter than a knock on wood.
    expect(cut.snare!.brightness).toBeGreaterThan(cut.kick!.brightness * 4);
  });

  it("plays its part just as loud when it was tapped softly", () => {
    for (const as of ["plain", "kick", "snare", "hat"] as Wear[]) {
      const loud = dress(cut.kick!.samples, as);
      const soft = dress(cut.kick!.samples.map((v) => v * 0.05), as);
      expect(top(loud)).toBeGreaterThan(0.4);
      expect(top(loud)).toBeLessThan(0.96);
      expect(top(loud.map((v, i) => v - soft[i]))).toBeLessThan(0.001);
    }
  });

  it("plays notes in tune when there is no hum", () => {
    for (const midi of [40, 45, 52, 60, 67, 72, 79, 84]) {
      const pitches = trackPitch(pluck(cut.kick!.samples, midi, 0.8), RATE, 0.001).filter((f) => f.t > 0.1 && f.t < 0.6).map((f) => f.midi!);
      expect(pitches.sort((a, b) => a - b)[pitches.length >> 1]).toBeCloseTo(midi, 1);
    }
  });
});

describe("a recording at another speed", () => {
  const tone = (hz: number) => Float32Array.from({ length: RATE / 2 }, (_, i) => Math.sin((2 * Math.PI * hz * i) / RATE));
  /** How much of a tone is in a sound, leaving out its ends. */
  const amount = (x: Float32Array, hz: number) => {
    let [a, b] = [0, 0];
    const edge = 1000;
    for (let i = edge; i < x.length - edge; i++) {
      a += x[i] * Math.cos((2 * Math.PI * hz * i) / RATE);
      b += x[i] * Math.sin((2 * Math.PI * hz * i) / RATE);
    }
    return (2 * Math.hypot(a, b)) / (x.length - 2 * edge);
  };

  it("moves up and down like tape", () => {
    expect(stretchTape(tone(1000), 2)).toHaveLength(RATE / 4);
    expect(amount(stretchTape(tone(1000), 2), 2000)).toBeCloseTo(1, 2);
    expect(amount(stretchTape(tone(1000), 0.5), 500)).toBeCloseTo(1, 2);
  });

  it("loses what gets too high, and doesn't fold it back down", () => {
    expect(amount(stretchTape(tone(15000), 2), RATE - 30000)).toBeLessThan(0.01);
  });
});

describe("following a recording while it is made", () => {
  /** Browsers hand sound over in pieces of different sizes, and the picture asks at its own pace. */
  const follow = (piece: number) => {
    const live = new Live(rate, 0.001);
    let drawn = 0;
    for (let i = 0; i < samples.length; i += piece) {
      live.add(samples.subarray(i, i + piece));
      if (live.seconds - drawn < 1 / 60) continue;
      drawn = live.seconds;
      live.update();
    }
    return live;
  };

  it("draws nearly what the real analysis finds, and nothing that wasn't there", () => {
    for (const piece of [128, 1024]) {
      const live = follow(piece);
      const near = (a: number, b: number) => Math.abs(a - b) < 0.03;
      expect(live.hits.every((l) => heard.hits.some((h) => near(h.time, l.time)))).toBe(true);
      expect(heard.hits.filter((h) => live.hits.some((l) => near(h.time, l.time))).length).toBeGreaterThanOrEqual(heard.hits.length - 2);
      const sung = heard.line.flatMap((f, i) => (f.midi === null ? [] : [{ i, midi: f.midi }]));
      const right = sung.filter(({ i, midi }) => Math.abs((live.line[i]?.midi ?? -99) - midi) < 0.6);
      expect(right.length / sung.length).toBeGreaterThan(0.8);
    }
  });
});
