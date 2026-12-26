import { isExtra, mixOf, type Beat, type SoundId } from "../engine/beat";
import type { RowId } from "../engine/types";

/** Words to offer when someone names a sound. */
export const IDEAS: Record<"tap" | "voice", string[]> = {
  tap: ["knock", "snap", "clap", "mug", "pen", "keys", "desk", "spoon", "door", "beatbox"],
  voice: ["hum", "whistle", "voice", "beatbox"],
};

/** Words for a tap, from dull to bright. */
const SOUNDS_LIKE: [below: number, words: string[]][] = [
  [1000, ["knock", "thump", "bump"]],
  [2800, ["tap", "pat", "flick"]],
  [4300, ["clap", "slap", "click"]],
  [Infinity, ["snap", "tick", "clink"]],
];

/** A first guess from how bright a tap sounds, not used yet in this beat. The user can always correct it. */
export function guessTap(brightness: number, taken: Iterable<string | undefined> = []): string {
  const words = SOUNDS_LIKE.find(([below]) => brightness < below)![1];
  const used = new Set(taken);
  return words.find((w) => !used.has(w)) ?? words[0];
}

const NO_ARTICLE = /^(a|an|the|my|our|your|his|her|their|its|some|this|that|these|those|one|two|three|four|\d+|\S+['’]s)\b/i;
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

/** What Cadence calls its own rows. */
export const ROW: Record<string, string> = { melody: "Melody", chords: "Chords", hat: "Hat", snare: "Snare", kick: "Kick", bass: "Bass" };

/** The sound of the user's that belongs to a row, if there can be one. */
export const soundOf = (row: RowId): SoundId | null => (row === "melody" ? "voice" : row === "chords" || row === "bass" ? null : row);

/** What a row is called: the user's own word for it when it plays their sound. */
export function labelOf(beat: Beat, row: RowId, has: ReadonlySet<SoundId>): { text: string; mine: boolean } {
  const id = soundOf(row);
  const { source } = mixOf(beat, row);
  const word = id && beat.names[id];
  if (word && has.has(id) && (beat.justMine || source !== "kit")) return { text: capital(word.replace(/^(an?|the)\s+/i, "")), mine: true };
  return { text: ROW[row] ?? "Sound", mine: has.size > 0 && (beat.justMine || source === "mine") };
}
