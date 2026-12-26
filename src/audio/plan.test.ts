import { describe, expect, it } from "vitest";
import { addSound, newBeat, putNote, setJustMine, setMix, songOf, lengthOf, type Beat, type SoundId } from "../engine/beat";
import { EXAMPLE } from "../engine/fixtures/example";
import { STYLE_ORDER } from "../engine/styles";
import { fillFor, plan, swung, unswung } from "./plan";

const OWN: SoundId[] = ["kick", "snare", "voice"];
const mine = new Set(OWN);
const nobody = new Set<SoundId>();
const start = (style: Beat["style"] = "lofi") => newBeat(EXAMPLE, OWN, style, { kick: "knock", snare: "snap", voice: "hum" });

describe("swing", () => {
  it("delays every second 16th and can be undone", () => {
    expect([0, 1, 2, 3].map((s) => swung(s, 0.2))).toEqual([0, 1.2, 2, 3.2]);
    for (const swing of [0, 0.08, 0.2, 1 / 3]) {
      let last = -Infinity;
      for (let s = 0; s < 8; s += 0.05) {
        const at = swung(s, swing);
        expect(at).toBeGreaterThan(last);
        expect(unswung(at, swing)).toBeCloseTo(s, 9);
        last = at;
      }
    }
  });
});

describe("what a beat plays", () => {
  it("is in order and inside the loop in every style", () => {
    for (const style of STYLE_ORDER) {
      const b = start(style);
      const plays = plan(b, mine);
      const steps = plays.map((p) => p.step);
      expect(steps).toEqual([...steps].sort((x, y) => x - y));
      expect(steps[0]).toBe(0);
      expect(steps.at(-1)).toBeLessThan(lengthOf(songOf(b)));
      for (const p of plays) expect(p.gain).toBeGreaterThan(0);
    }
  });

  it("is only the user's sounds when they ask for that", () => {
    const plays = plan(setJustMine(start(), true), mine);
    expect(plays.every((p) => p.mine)).toBe(true);
    // Even the hats, the chords and the bass, which they never played.
    expect(new Set(plays.map((p) => p.row))).toEqual(new Set(["kick", "snare", "hat", "melody", "chords", "bass"]));
  });

  it("is only Cadence's when the user has no sounds", () => {
    expect(plan(start(), nobody).some((p) => p.mine)).toBe(false);
  });

  it("follows the mixer", () => {
    const loud = (b: Beat) => plan(b, mine).filter((p) => p.row === "kick").map((p) => p.gain);
    const b = start();
    expect(loud(setMix(b, "kick", { on: false }))).toEqual([]);
    loud(setMix(b, "kick", { level: -6 })).forEach((g, i) => expect(g / loud(b)[i]).toBeCloseTo(0.501, 3));
    expect(plan(setMix(b, "kick", { source: "kit" }), mine).some((p) => p.row === "kick" && p.mine)).toBe(false);
  });

  it("makes a tap a drum only when it has to stand in for one", () => {
    const wear = (b: Beat, row: string) => new Set(plan(b, mine).flatMap((p) => (p.row === row && p.asset.make === "tap" ? [p.asset.as] : [])));
    const b = start();
    expect(wear(b, "kick")).toEqual(new Set(["plain"]));
    expect(wear(setMix(b, "kick", { source: "mine" }), "kick")).toEqual(new Set(["kick"]));
    expect(wear(setJustMine(b, true), "hat")).toEqual(new Set(["hat"]));
    const { beat, kind } = addSound(b, [{ step: 2, velocity: 1 }], "mug");
    const plays = plan(beat, new Set<SoundId>([...OWN, kind])).filter((p) => p.row === kind);
    expect(plays.map((p) => p.asset)).toEqual([{ make: "tap", sound: kind, as: "plain" }]);
  });

  it("sings notes that touch in one breath", () => {
    const phrases = (b: Beat) => plan(b, mine).flatMap((p) => (p.asset.make === "sung" ? [p.asset.notes.length] : []));
    const b = start();
    const { melody } = songOf(b);
    expect(phrases(b).reduce((s, n) => s + n, 0)).toBe(melody.length);
    // A shorter note in the middle leaves a gap to breathe in.
    const shorter = putNote(b, "melody", { ...melody[3], length: 1 }, 3).beat;
    expect(phrases(shorter).length).toBe(phrases(b).length + 1);
  });
});

describe("the fill before the drop", () => {
  it("gets faster and is over in time", () => {
    const steps = fillFor(start(), mine).map((p) => p.step);
    const gaps = steps.slice(1).map((s, i) => s - steps[i]);
    expect(gaps.every((g, i) => g > 0 && (i === 0 || g <= gaps[i - 1]))).toBe(true);
    expect(steps.at(-1)).toBeLessThan(0);
  });

  it("is played on something the user tapped if there is one", () => {
    expect(fillFor(start(), mine).every((p) => p.mine)).toBe(true);
    expect(fillFor(start(), new Set<SoundId>(["voice"])).every((p) => p.asset.make === "kit")).toBe(true);
  });
});
