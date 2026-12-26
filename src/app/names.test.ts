import { describe, expect, it } from "vitest";
import { newBeat, setJustMine, setMix, type SoundId } from "../engine/beat";
import { EXAMPLE } from "../engine/fixtures/example";
import { guessTap, IDEAS, labelOf, madeOf, sentence, withArticle } from "./names";

describe("naming sounds", () => {
  it("guesses from dull to bright, and never the same word twice", () => {
    expect([300, 1900, 3500, 9000].map((b) => guessTap(b))).toEqual(["knock", "tap", "clap", "snap"]);
    expect(guessTap(300, ["knock"])).toBe("thump");
    expect(guessTap(300, ["knock", "thump", "bump"])).toBe("knock");
  });

  it("puts the right little word in front", () => {
    const said = { knock: "a knock", "old door": "an old door", "my keys": "my keys", keys: "keys", glass: "a glass", "Mum’s mug": "Mum’s mug", "two spoons": "two spoons", "a pen": "a pen", "the desk": "the desk" };
    for (const [name, full] of Object.entries(said)) expect(withArticle(name)).toBe(full);
    for (const name of [...IDEAS.tap, ...IDEAS.voice]) expect(withArticle(name)).toMatch(/^(an? \w+|keys)$/);
  });

  it("says what a beat is made of, the voice last and each thing once", () => {
    expect(sentence({ voice: "hum", extra1: "mug", hat: "Knock", snare: "snap", kick: "knock" })).toBe("a knock, a snap, a mug and a hum");
    expect(sentence({ kick: "keys" })).toBe("keys");
    expect(sentence({})).toBe("nothing");
    expect(madeOf({ extra10: "pen", extra2: "mug", voice: "hum" }).map((m) => m.name)).toEqual(["mug", "pen", "hum"]);
  });

  it("calls a row by the user's word only while it plays their sound", () => {
    const b = newBeat(EXAMPLE, ["kick", "voice"], "lofi", { kick: "a knock", voice: "hum" });
    const has = new Set<SoundId>(["kick", "voice"]);
    expect(labelOf(b, "kick", has)).toEqual({ text: "Knock", mine: true });
    expect(labelOf(b, "melody", has)).toEqual({ text: "Hum", mine: true });
    expect(labelOf(b, "snare", has)).toEqual({ text: "Snare", mine: false });
    expect(labelOf(setMix(b, "kick", { source: "kit" }), "kick", has)).toEqual({ text: "Kick", mine: false });
    // Playing only their sounds, every row is theirs.
    expect(labelOf(setJustMine(b, true), "bass", has)).toEqual({ text: "Bass", mine: true });
  });
});
