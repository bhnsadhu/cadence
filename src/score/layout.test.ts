import { describe, expect, it } from "vitest";
import type { RowId } from "../engine/types";
import { between, endX, layoutScore, midiAtY, pageWidth, pitchY, rowAtY, rowOf, stepAtX, stepX, type Layout } from "./layout";

const ROWS: RowId[] = ["melody", "chords", "hat", "snare", "kick", "extra1", "bass"];
const base = { width: 1280, height: 600, bars: 4, rows: ROWS, melody: [{ midi: 57 }, { midi: 69 }], bass: [{ midi: 33 }, { midi: 40 }], left: 90, right: 24, top: 80 };
/** The whole song at once, two bars with the next ones peeking in, and one screen after the other. */
const KINDS: Record<string, Layout> = { whole: layoutScore(base), folded: layoutScore({ ...base, fold: 90 }), screens: layoutScore({ ...base, fold: "screen" }) };

describe("the score on the screen", () => {
  for (const [name, L] of Object.entries(KINDS)) {
    it(`finds every step again where it was drawn (${name})`, () => {
      for (let step = 0; step < 64; step++) {
        expect(stepAtX(L, stepX(L, step))).toBe(step);
        if (step) expect(stepX(L, step)).toBeGreaterThan(stepX(L, step - 1));
      }
      expect(stepAtX(L, L.left - 5)).toBeNull();
      expect(stepAtX(L, stepX(L, 63) + L.step + L.gutter + (L.fold ?? 0))).toBeNull();
    });
  }

  it("fills the width it has, and a page at a time when it is folded", () => {
    const { whole, folded, screens } = KINDS;
    expect(stepX(whole, 63) + whole.step / 2).toBeCloseTo(1280 - 24, 6);
    for (const L of [folded, screens]) {
      expect(stepX(L, 31) + L.step / 2).toBeCloseTo(1280 - 24, 6);
      expect(stepX(L, 32) - stepX(L, 0)).toBeCloseTo(pageWidth(L), 6);
    }
    // One screen further, the next two bars are exactly where these were.
    expect(pageWidth(screens)).toBeCloseTo(1280, 6);
  });

  it("stacks its rows without gaps", () => {
    const { rows } = KINDS.whole;
    expect(rows.map((r) => r.id)).toEqual(ROWS);
    rows.forEach((r, i) => expect(r.top).toBeCloseTo(i ? rows[i - 1].top + rows[i - 1].height : 80, 6));
    expect(rows.at(-1)!.top + rows.at(-1)!.height).toBeCloseTo(680, 6);
    for (const r of rows) expect(rowAtY(KINDS.whole, r.mid)?.id).toBe(r.id);
    expect(rowAtY(KINDS.whole, 79)).toBeNull();
  });

  it("draws high notes high, inside their row, and reads them back", () => {
    for (const voice of ["melody", "bass"] as const) {
      const L = KINDS.whole;
      const row = rowOf(L, voice)!;
      const ys = base[voice].map((n) => pitchY(row, L[voice], n.midi));
      expect(ys[1]).toBeLessThan(ys[0]);
      for (const [i, y] of ys.entries()) {
        expect(y - L.dot).toBeGreaterThan(row.top);
        expect(y + L.dot).toBeLessThan(row.top + row.height);
        expect(midiAtY(row, L[voice], y)).toBeCloseTo(base[voice][i].midi, 6);
      }
    }
  });

  it("doesn't blow up a tune of two neighbouring notes", () => {
    const narrow = layoutScore({ ...base, melody: [{ midi: 60 }, { midi: 61 }] });
    expect(narrow.melody.semitone).toBe(KINDS.whole.melody.semitone);
  });

  it("leaves a gap between notes that follow each other", () => {
    const L = KINDS.whole;
    expect(endX(L, 4)).toBeLessThan(stepX(L, 4));
    expect(endX(L, 4)).toBeGreaterThan(stepX(L, 3));
  });

  it("glides from one layout to another", () => {
    const [a, b] = [KINDS.whole, KINDS.screens];
    for (const step of [0, 17, 63]) {
      expect(stepX(between(a, b, 0), step)).toBeCloseTo(stepX(a, step), 6);
      expect(stepX(between(a, b, 1), step)).toBeCloseTo(stepX(b, step), 6);
      const half = stepX(between(a, b, 0.5), step);
      expect(half).toBeGreaterThanOrEqual(stepX(a, step));
      expect(half).toBeLessThanOrEqual(stepX(b, step));
    }
  });
});
