import { isExtra, type Beat, type SoundId } from "../engine/beat";

/** Words to offer when someone names a sound. */
export const IDEAS: Record<"tap" | "voice", string[]> = {
  tap: ["knock", "snap", "clap", "mug", "pen", "keys", "desk", "spoon", "door", "beatbox"],
  voice: ["hum", "whistle", "voice", "beatbox"],
};

/** A first guess from how bright a tap sounds. The user can always correct it. */
export function guessTap(brightness: number): string {
  if (brightness < 1000) return "knock";
  if (brightness < 2800) return "tap";
  if (brightness < 4300) return "clap";
  return "snap";
}

const NO_ARTICLE = /^(a|an|the|my|our|your|his|her|their|its|some|this|that|these|those|one|two|three|four|\d+|\S+'s)\b/i;
const PLURAL = /[^su]s$/i;

/** "knock" becomes "a knock", "my keys" stays as it is. */
export function withArticle(name: string): string {
  if (NO_ARTICLE.test(name) || PLURAL.test(name)) return name;
  return `${/^[aeiou]/i.test(name) ? "an" : "a"} ${name}`;
}

const ORDER = ["kick", "snare", "hat"];
const rank = (s: string) => (isExtra(s) ? 10 + Number(s.slice(5)) : s === "voice" ? 99 : ORDER.indexOf(s));

/** What the beat is made of, each thing once, the voice last. */
export function madeOf(names: Beat["names"]): { sound: SoundId; name: string }[] {
  const seen = new Set<string>();
  return (Object.keys(names) as SoundId[])
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((sound) => {
      const name = names[sound]!;
      const key = name.toLowerCase();
      return seen.has(key) ? [] : (seen.add(key), [{ sound, name }]);
    });
}

/** "a knock, a snap and a hum" */
export function sentence(names: Beat["names"]): string {
  const words = madeOf(names).map((m) => withArticle(m.name));
  return words.length < 2 ? (words[0] ?? "nothing") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
