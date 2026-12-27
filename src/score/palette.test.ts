import { expect, it } from "vitest";
import { ADDED, FIELD, YOURS } from "./palette";

const light = (hex: string) =>
  [1, 3, 5]
    .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
/** How far apart two colours are, from 1 to 21, the way accessibility rules count it. */
const contrast = (a: string, b: string) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);

it("keeps what is yours and what was added easy to tell from every style's colour", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
  for (const field of Object.values(FIELD)) {
    // Enough for shapes and big or bold words, but not for small ones. White words have to be big.
    expect(contrast(YOURS, field)).toBeGreaterThan(3);
    // Enough for words of any size.
    expect(contrast(ADDED, field)).toBeGreaterThan(5);
  }
});
