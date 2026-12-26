import { isExtra, lengthOf, songOf, type Beat, type SoundId } from "../engine/beat";
import type { Heard, KitKind, Song } from "../engine/types";
import { madeOf, withArticle } from "../app/names";
import { fillFor, plan, swung, type Mine, type Play } from "../audio/plan";
import type { Take } from "../audio/recorder";
import { spanOf } from "../score/scenes";
import type { Sketches } from "../sound/sketch";

/** What the user recorded for a beat. */
export interface Recordings {
  take: Take;
  heard: Heard;
  /** Sounds that were recorded later, on their own. */
  taps: Partial<Record<SoundId, Float32Array>>;
  /** A later hum that took over as the voice. */
  voice?: { take: Take; heard: Heard };
  /** The beat came in a link. This is what its recording was made from. */
  sketches?: Sketches;
}

/** Which sound a hit in the recording is. */
export function soundAt(rec: Recordings, hit: number): SoundId {
  const { kind } = rec.heard.hits[hit];
  return rec.sketches?.sounds[hit] ?? (kind === "openhat" ? "hat" : kind);
}

/** One thing the beat is made out of, as it is written in the clip. */
export interface Word {
  text: string;
  /** Every moment it is heard, in seconds from the start of the clip. The first one fills in the blank. */
  beats: number[];
}

/** Something from before the beat that has to be heard. */
export type Cue = { at: number; take: Take; from: number; seconds: number } | { at: number; play: Play };

/**
 * The clip people post: the real recording draws itself while it sounds, snaps to the beat, and the
 * beat drops. All times are in seconds from the start.
 */
export interface Story {
  beat: Beat;
  has: Mine;
  /** The recording on the clock of the clip. */
  heard: Heard;
  /** The user's part of the song, with each hit and note pointing at where it was in `heard`. */
  snapped: Song;
  words: Word[];
  cues: Cue[];
  snapAt: number;
  dropAt: number;
  endAt: number;
  seconds: number;
  loops: number;
}

/** Long enough to see that something is about to start. */
const LEAD = 0.22;
const POP = 0.45;
const ENDING = 2.4;
/** About how long the beat should play. */
const PLAYING = 12;

export function tellStory(beat: Beat, has: Mine, rec: Recordings): Story {
  const song = songOf(beat);
  const stepSeconds = 60 / song.bpm / 4;
  const cues: Cue[] = [];
  const groups = madeOf(beat.names).map((w) => ({
    text: w.name,
    sounds: new Set((Object.keys(beat.names) as SoundId[]).filter((k) => beat.names[k]!.toLowerCase() === w.name.toLowerCase())),
    beats: [] as number[],
  }));
  const heardAs = (sound: SoundId, at: number) => groups.find((g) => g.sounds.has(sound))?.beats.push(at);

  // First the recording. A hum that was made again later replaces it, and then each tap is shown by itself.
  const main = rec.voice ?? rec;
  const extras = Object.keys({ ...rec.sketches?.taps, ...rec.taps }).filter(isExtra);
  const alone = (["kick", "snare", "hat", ...extras] as SoundId[]).filter((s) => has.has(s) && (rec.voice || rec.taps[s]));
  const hits: Heard["hits"] = [];
  const popped: SoundId[] = [];
  let at = LEAD;
  const pops = () => {
    for (const sound of alone) {
      cues.push({ at, play: { step: 0, row: sound as "kick", mine: true, asset: { make: "tap", sound, as: "plain" }, gain: 1, rate: 1, seconds: 0 } });
      hits.push({ time: at, end: at + 0.1, kind: isExtra(sound) ? "snare" : (sound as KitKind), velocity: 0.9 });
      heardAs(sound, at);
      popped.push(sound);
      at += POP;
    }
  };
  if (rec.voice) pops();

  const span = spanOf(main.heard);
  const shift = at - span.start;
  cues.push({ at, take: main.take, from: span.start, seconds: span.seconds + 0.12 });
  const first = hits.length;
  if (!rec.voice) {
    main.heard.hits.forEach((h, i) => {
      hits.push({ ...h, time: h.time + shift, end: h.end + shift });
      const sound = soundAt(rec, i);
      if (!rec.taps[sound]) heardAs(sound, h.time + shift);
    });
  }
  const notes = main.heard.notes.map((n) => ({ ...n, start: n.start + shift, end: n.end + shift }));
  for (const n of notes) heardAs("voice", n.start);
  at += span.seconds;
  if (!rec.voice && alone.length) {
    at += 0.2;
    pops();
    at -= POP - 0.25;
  }
  const frames = Math.round(shift * 100);
  const empty = { midi: null, level: 0 };
  const line = Array.from({ length: Math.ceil(at * 100) }, (_, i) => main.heard.line[i - frames] ?? empty);
  const heard: Heard = { ...main.heard, seconds: at, hits, notes, line };

  // Sounds shown by themselves fly to the first place they are played.
  const drums = song.drums.map((d) => ({ ...d, from: rec.voice || d.from === undefined ? undefined : d.from + first }));
  popped.forEach((sound, i) => {
    const target = drums.find((d) => d.kind === sound && d.yours && d.from === undefined);
    if (target) target.from = rec.voice ? i : hits.length - popped.length + i;
  });

  const snapAt = at + 0.08;
  const fill = fillFor(beat, has);
  const steps = (song.bpm > 108 ? 4 : 2) * 4;
  const dropAt = snapAt + steps * stepSeconds;
  for (const play of fill) {
    if (play.step < -steps) continue;
    const time = dropAt + play.step * stepSeconds;
    cues.push({ at: time, play });
    if (play.asset.make === "tap") heardAs(play.asset.sound, time);
  }

  const total = lengthOf(song);
  const loopSeconds = total * stepSeconds;
  const loops = Math.max(1, Math.round(PLAYING / loopSeconds));
  const plays = plan(beat, has);
  for (let round = 0; round < loops; round++) {
    for (const p of plays) {
      if (!p.mine) continue;
      const time = dropAt + swung(round * total + p.step, song.swing) * stepSeconds;
      if (p.asset.make === "tap") heardAs(p.asset.sound, time);
      if (p.asset.make === "sung") for (const n of p.asset.notes) heardAs("voice", time + n.start);
    }
  }
  const endAt = dropAt + loops * loopSeconds;
  return {
    beat,
    has,
    heard,
    snapped: { ...song, drums },
    words: groups.map(({ text, beats }) => ({ text, beats: beats.sort((a, b) => a - b) })),
    cues,
    snapAt,
    dropAt,
    endAt,
    seconds: endAt + ENDING,
    loops,
  };
}

/** The sentence on the clip, taken apart so each thing can be a blank until it is heard. */
export function sentenceOf(story: Story): { text: string; word: number | null; after: string }[] {
  const out: { text: string; word: number | null; after: string }[] = [];
  const say = (text: string) => text.split(" ").forEach((t) => t && out.push({ text: t, word: null, after: "" }));
  say(story.beat.justMine ? "Made out of nothing but" : "Made out of");
  story.words.forEach(({ text }, i) => {
    if (i > 0 && i === story.words.length - 1) say("and");
    const full = withArticle(text);
    say(full.slice(0, full.length - text.length));
    const parts = text.split(/\s+/);
    const end = i === story.words.length - 1 ? "." : i < story.words.length - 2 ? "," : "";
    parts.forEach((t, k) => out.push({ text: t, word: i, after: k === parts.length - 1 ? end : "" }));
  });
  return out;
}
