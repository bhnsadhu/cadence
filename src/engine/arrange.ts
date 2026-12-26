import { chooseChords, type Slot } from "./harmony";
import { STYLES, type StyleDef } from "./styles";
import { chordName, chordOnDegree, isDiminished, midiInOctave, voiceChord } from "./theory";
import type { Analysis, Choice, Chord, DrumHit, DrumKind, Key, KitKind, Note, Song, StyleId } from "./types";
import { STEPS_PER_BAR } from "./types";

/** Builds a full beat around what the user recorded, in the given style. */
export function arrange(analysis: Analysis, styleId: StyleId): Song {
  const style = STYLES[styleId];
  const fitted = fitTempo(analysis, style);
  const key: Key = analysis.key ?? style.defaultKey;
  const { bars, melody } = fitted;
  const drums = buildDrums(fitted.drums, bars, style);
  const harmony = findHarmony(melody, bars, key, style);
  const chords = playChords(harmony, key, style);
  return {
    style: styleId,
    bpm: fitted.bpm,
    bars,
    key,
    swing: style.swing,
    scale: fitted.scale,
    drums,
    bass: buildBass(harmony, drums, bars, key, style),
    harmony,
    chords,
    melody,
  };
}

/**
 * Doubles or halves the user's tempo when that lands closer to the style's home tempo.
 * The grid is rescaled with it, so the rhythm the user performed is unchanged.
 */
export function fitTempo(a: Analysis, style: StyleDef): Analysis & { scale: number } {
  const hasContent = a.drums.length > 0 || a.melody.length > 0;
  const [lo, hi] = style.bpmRange;
  if (!hasContent) return { ...a, bpm: Math.round((lo + hi) / 2), scale: 1 };
  // Distance in octaves of tempo, so 60->120 and 120->240 count the same.
  const dist = (b: number) => (b < lo ? Math.log2(lo / b) : b > hi ? Math.log2(b / hi) : 0);
  let scale = 1;
  for (const f of [2, 0.5]) if (dist(a.bpm * f) < dist(a.bpm * scale) - 0.05) scale = f;
  // The grid holds the rhythm, so tempo can move into the style's range without changing it.
  const bpm = Math.round(Math.min(hi, Math.max(lo, a.bpm * scale)));
  if (scale === 1) return { ...a, bpm, scale };

  // At twice the tempo a 16th lasts half as long, so the same moment is twice as many steps in.
  let bars = a.bars * scale;
  let drums = a.drums.map((d) => ({ ...d, step: d.step * scale }));
  let melody = a.melody.map((n) => ({ ...n, step: n.step * scale, length: Math.max(0.5, n.length * scale) }));
  if (bars < 2) {
    // Half the tempo squeezes the idea into one bar: repeat it.
    bars = 2;
    drums = [...drums, ...drums.map((d) => ({ ...d, step: d.step + STEPS_PER_BAR }))];
    melody = [...melody, ...melody.map((n) => ({ ...n, step: n.step + STEPS_PER_BAR }))];
  }
  if (bars > 8) {
    bars = 8;
    drums = drums.filter((d) => d.step < bars * STEPS_PER_BAR);
    melody = melody.filter((n) => n.step < bars * STEPS_PER_BAR);
  }
  return { ...a, bpm, bars, drums, melody, scale };
}

/** The user's hits stay exactly as played. The style fills the parts they left out. */
function buildDrums(user: DrumHit[], bars: number, style: StyleDef): DrumHit[] {
  const total = bars * STEPS_PER_BAR;
  const out = [...user];
  const near = (kind: DrumKind, step: number, room: number) => user.some((d) => d.kind === kind && Math.abs(d.step - step) < room);
  const played = (kind: DrumKind) => user.some((d) => d.kind === kind);
  const fill = (kind: KitKind, pattern: [number, number][], keep: (step: number) => boolean = () => true) => {
    for (let from = 0; from < total; from += 2 * STEPS_PER_BAR) {
      for (const [s, velocity] of pattern) if (from + s < total && keep(from + s)) out.push({ step: from + s, kind, velocity });
    }
  };

  if (!played("kick")) fill("kick", style.drums.kick);
  else {
    fill("kick", style.always.kick, (s) => !near("kick", s, 1.5));
    // A loop with nothing on the one falls over.
    if (!near("kick", 0, 2) && !out.some((d) => d.kind === "kick" && d.step === 0)) out.push({ step: 0, kind: "kick", velocity: 0.9 });
  }
  if (!played("snare")) fill("snare", style.drums.snare, (s) => !near("kick", s, 0.5));
  else fill("snare", style.always.snare, (s) => !near("snare", s, 1.5));
  if (!played("hat")) fill("hat", style.drums.hat);
  fill("openhat", style.drums.openhat, (s) => !near("hat", s, 0.5));

  const seen = new Set<string>();
  return out
    .filter((h) => h.step >= 0 && h.step < total)
    .filter((h) => {
      const k = `${h.step}:${h.kind}`;
      return seen.has(k) ? false : seen.add(k);
    })
    .sort((a, b) => a.step - b.step);
}

export function chordSlots(bars: number, style: StyleDef): Slot[] {
  const length = style.quickChords && bars <= 2 ? STEPS_PER_BAR / 2 : STEPS_PER_BAR;
  return Array.from({ length: (bars * STEPS_PER_BAR) / length }, (_, i) => ({ step: i * length, length }));
}

export function findHarmony(melody: Note[], bars: number, key: Key, style: StyleDef): Choice[] {
  const slots = chordSlots(bars, style);
  const degrees = chooseChords(melody, slots, key, style.progression[key.mode]);
  return slots.map((slot, i) => ({ ...slot, degree: degrees[i] }));
}

/**
 * The step of the scale a chord is really built on. Going from minor to major can leave a sour one
 * behind. Unless the user picked it, the chord a third below plays in its place, which has the same
 * three notes in it as soon as it has a seventh.
 */
export const degreeOf = (c: Choice, key: Key): number => (!c.yours && isDiminished(key, c.degree) ? (c.degree + 5) % 7 : c.degree);

/** Turns a row of chord choices into what the keys play. */
export function playChords(choices: Choice[], key: Key, style: StyleDef): Chord[] {
  let last: number[] | null = null;
  return choices.flatMap((c) => {
    const degree = degreeOf(c, key);
    const pcs = chordOnDegree(key, degree, style.chordSize);
    // The bass plays the root, so rich chords leave it out and stay clear.
    const midis = voiceChord(style.chordSize > 3 ? pcs.slice(1) : pcs, last, style.keysAt);
    last = midis;
    const pattern = c.length > STEPS_PER_BAR / 2 ? style.keys.bar : style.keys.half;
    return pattern.map(([at, length, velocity]) => ({
      step: c.step + at,
      length,
      velocity,
      midis,
      name: chordName(pcs, key),
      root: pcs[0],
      degree,
      ...(c.yours ? { yours: true } : null),
    }));
  });
}

/** Holds the roots, locks to the kick, and walks into each new chord. */
export function buildBass(harmony: Choice[], drums: DrumHit[], bars: number, key: Key, style: StyleDef): Note[] {
  const total = bars * STEPS_PER_BAR;
  const kicks = [...new Set(drums.filter((d) => d.kind === "kick").map((d) => d.step))];
  const rootOf = (degree: number) => midiInOctave(chordOnDegree(key, degree, 3)[0], style.bassFrom);
  const out: Note[] = [];
  harmony.forEach((chord, i) => {
    const start = chord.step;
    const end = harmony[i + 1]?.step ?? total;
    const degree = degreeOf(chord, key);
    const root = rootOf(degree);
    const [low, , high] = chordOnDegree(key, degree, 3);
    const fifth = root + ((high - low + 12) % 12);
    const next = degreeOf(harmony[(i + 1) % harmony.length], key);
    const target = rootOf(next);
    const add = (step: number, length: number, midi: number, velocity: number) => {
      if (step < end) out.push({ step, length: Math.min(length, end - step), midi, velocity });
    };

    if (style.id === "house") {
      // Between the kicks, where there is room for it.
      for (let s = start + 2; s < end; s += 4) add(s, 1.5, (s - start) % 16 === 14 ? fifth : root, 0.85);
      return;
    }
    // Otherwise the bass speaks when the kick does.
    const minimum = style.id === "trap" ? 2 : 3;
    const hits = [start];
    for (const k of kicks) if (k > start && k < end && k - hits.at(-1)! >= minimum) hits.push(k);
    const walks = style.id !== "trap" && next !== degree && end - hits.at(-1)! >= 4;
    const approach = walks ? end - (style.id === "lofi" ? 2 : 1) : null;
    hits.forEach((s, k) => {
      const length = (hits[k + 1] ?? approach ?? end) - s;
      const held = style.id === "trap" ? length : Math.min(length, style.id === "lofi" ? 6 : 4);
      const jump = style.id === "trap" && k === hits.length - 1 && hits.length > 2;
      add(s, held, jump ? root + 12 : root, k === 0 ? 0.9 : 0.8);
    });
    // One step away from the next root, from the side the bass is already on.
    if (approach !== null) add(approach, end - approach, target > root ? target - 1 : target < root ? target + 1 : fifth, 0.65);
  });
  return out;
}
