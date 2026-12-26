import { describe, expect, it } from "vitest";
import { mulberry32 } from "../engine/dsp";
import { fromLetters, Pack, toLetters } from "./pack";

type Item = { what: "flag"; v: boolean } | { what: "pick" | "even"; bits: number; v: number } | { what: "count" | "signed"; v: number };

/** Writes a list of values, or reads them back when given bytes. */
function carry(p: Pack, items: Item[], reading: boolean): (number | boolean)[] {
  return items.map((x) => {
    if (x.what === "flag") return p.flag("f", reading ? undefined : x.v);
    if (x.what === "pick") return p.pick(`p${x.bits}`, x.bits, reading ? undefined : x.v);
    if (x.what === "even") return p.even(x.bits, reading ? undefined : x.v);
    return p[x.what](x.what, reading ? undefined : x.v);
  });
}

describe("packing numbers into letters", () => {
  const r = mulberry32(11);
  const int = (n: number) => Math.floor(r() * n);
  const message = (length: number): Item[] =>
    Array.from({ length }, (): Item => {
      const bits = 1 + int(8);
      return [
        { what: "flag", v: r() < 0.2 } as const,
        { what: "pick", bits, v: int(1 << bits) } as const,
        { what: "even", bits, v: int(1 << bits) } as const,
        { what: "count", v: r() < 0.9 ? int(20) : int(8191) } as const,
        { what: "signed", v: int(4000) - 2000 } as const,
      ][int(5)];
    });

  it("reads back exactly what was written", () => {
    for (let round = 0; round < 300; round++) {
      const items = message(int(120));
      const p = new Pack();
      carry(p, items, false);
      const bytes = fromLetters(toLetters(p.finish()));
      expect(bytes).not.toBeNull();
      expect(carry(new Pack(bytes!), items, true)).toEqual(items.map((x) => x.v));
    }
  });

  it("learns what comes often", () => {
    const p = new Pack();
    for (let i = 0; i < 800; i++) p.flag("yours", i % 100 === 0);
    // 800 answers, and 100 bytes if each took a bit.
    expect(p.finish().length).toBeLessThan(16);
  });

  it("notices every wrong, missing or extra letter", () => {
    const p = new Pack();
    carry(p, message(60), false);
    const code = toLetters(p.finish());
    for (let i = 0; i < code.length; i++) {
      expect(fromLetters(code.slice(0, i) + (code[i] === "7" ? "8" : "7") + code.slice(i + 1))).toBeNull();
      expect(fromLetters(code.slice(0, i) + code.slice(i + 1))).toBeNull();
    }
    for (const bad of ["", "1", "hello", "not a link", `${code}.`, `${code}0`, "0".repeat(300), "z".repeat(5000)]) expect(fromLetters(bad)).toBeNull();
  });
});
