import { mulberry32 } from "./dsp";
import { STYLES, type StyleDef } from "./styles";
import { chordName, chordOnDegree, isDiminished, midiInOctave, voice } from "./theory";
import type { Analysis, Chord, DrumHit, DrumKind, Key, Note, Song, StyleId } from "./types";
import { STEPS_PER_BAR } from "./types";

/** Builds a full beat around what the user recorded, in the given style. */
export function arrange(analysis: Analysis, styleId: StyleId): Song {
  const style = STYLES[styleId];
  const fitted = fitTempo(analysis, style);
  const key: Key = analysis.key ?? style.defaultKey;
  const rand = mulberry32(seedOf(analysis, styleId));

  const drums = buildDrums(fitted.drums, fitted.bars, style, rand);
  const chords = buildChords(fitted.melody, fitted.bars, key, style);
  const bass = buildBass(chords, drums, style);

  return {
    style: styleId,
    bpm: fitted.bpm,
    bars: fitted.bars,
    key,
    swing: style.swing,
    drums,
    bass,
    chords,
    melody: fitted.melody,
  };
}

/**
 * Doubles or halves the user's tempo when that lands closer to the style's home tempo.
 * The grid is rescaled with it, so the rhythm the user performed is unchanged.
 */
export function fitTempo(a: Analysis, style: StyleDef): Analysis {
  const hasContent = a.drums.length > 0 || a.melody.length > 0;
  const [lo, hi] = style.bpmRange;
  if (!hasContent) return { ...a, bpm: Math.round((lo + hi) / 2) };
  // Distance in octaves of tempo, so 60->120 and 120->240 count the same.
  const dist = (b: number) => (b < lo ? Math.log2(lo / b) : b > hi ? Math.log2(b / hi) : 0);
  let factor = 1;
  for (const f of [2, 0.5]) if (dist(a.bpm * f) < dist(a.bpm * factor) - 0.05) factor = f;
  // The grid holds the rhythm, so tempo can move into the style's range without changing it.
  const bpm = Math.round(Math.min(hi, Math.max(lo, a.bpm * factor)));
  if (factor === 1) return { ...a, bpm };

  // At twice the tempo a 16th lasts half as long, so the same moment is twice as many steps in.
  const scaleStep = (s: number) => s * factor;
  let bars = a.bars * factor;
  let drums = a.drums.map((d) => ({ ...d, step: scaleStep(d.step) }));
  let melody = a.melody.map((n) => ({ ...n, step: scaleStep(n.step), length: Math.max(0.5, scaleStep(n.length)) }));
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
  return { ...a, bpm, bars, drums, melody };
}

function seedOf(a: Analysis, styleId: StyleId): number {
  let h = 2166136261;
  const mix = (v: number) => {
    h ^= Math.round(v * 100);
    h = Math.imul(h, 16777619);
  };
  mix(a.bpm);
  a.drums.forEach((d) => mix(d.step));
  a.melody.forEach((n) => mix(n.midi));
  for (const c of styleId) mix(c.charCodeAt(0));
  return h >>> 0;
}

function buildDrums(user: DrumHit[], bars: number, style: StyleDef, rand: () => number): DrumHit[] {
  const has = (k: DrumKind) => user.some((d) => d.kind === k);
  const out: DrumHit[] = [...user];
  const total = bars * STEPS_PER_BAR;
  const add = (kind: DrumKind, steps: number[], vel: (s: number) => number) => {
    for (let b = 0; b < bars; b++) {
      for (const s of steps) out.push({ step: b * STEPS_PER_BAR + s, kind, velocity: vel(s) });
    }
  };
  const jitter = () => (rand() - 0.5) * 0.16;

  if (!has("kick")) add("kick", style.template.kick, (s) => (s === 0 ? 0.95 : 0.8));
  if (!has("snare")) add("snare", style.template.snare, () => 0.9);
  if (!has("hat")) {
    add("hat", style.template.hat, (s) => {
      const base = s % 4 === 0 ? 0.7 : s % 2 === 0 ? 0.5 : 0.35;
      return Math.max(0.15, base + jitter());
    });
  }
  if (style.template.openhat.length) add("openhat", style.template.openhat, () => 0.55);

  // Trap: a 32nd-note hat roll into every second bar.
  if (style.id === "trap") {
    for (let b = 1; b < bars; b += 2) {
      const base = b * STEPS_PER_BAR;
      for (const s of [12.5, 13.5, 14.5, 15.5]) out.push({ step: base + s, kind: "hat", velocity: 0.4 + rand() * 0.2 });
    }
  }

  // Merge duplicates (same step and kind), keep the loudest.
  const map = new Map<string, DrumHit>();
  for (const h of out) {
    if (h.step < 0 || h.step >= total) continue;
    const k = `${h.step}:${h.kind}`;
    const prev = map.get(k);
    if (!prev || prev.velocity < h.velocity) map.set(k, h);
  }
  return [...map.values()].sort((a, b) => a.step - b.step);
}

function chordRhythm(style: StyleDef): { step: number; length: number }[] {
  switch (style.id) {
    case "house":
      return [2, 6, 10, 14].map((step) => ({ step, length: 1 }));
    case "boombap":
      return [
        { step: 0, length: 7 },
        { step: 10, length: 6 },
      ];
    default:
      return [{ step: 0, length: 16 }];
  }
}

/** One chord per bar, chosen to agree with the melody notes in that bar. */
export function buildChords(melody: Note[], bars: number, key: Key, style: StyleDef): Chord[] {
  const out: Chord[] = [];
  const progression = style.progression[key.mode];
  let prevDegree = -1;
  for (let b = 0; b < bars; b++) {
    const start = b * STEPS_PER_BAR;
    const end = start + STEPS_PER_BAR;
    const weights = new Array(12).fill(0);
    let total = 0;
    for (const n of melody) {
      const overlap = Math.min(end, n.step + n.length) - Math.max(start, n.step);
      if (overlap <= 0) continue;
      const strong = n.step >= start && (n.step - start) % 4 === 0 ? 1.5 : 1;
      const w = overlap * strong;
      weights[((n.midi % 12) + 12) % 12] += w;
      total += w;
    }

    const fallback = progression[b % progression.length];
    let degree = fallback;
    if (total > 0) {
      let bestScore = -Infinity;
      for (let d = 0; d < 7; d++) {
        if (isDiminished(key, d)) continue;
        const tones = chordOnDegree(key, d, 4);
        let fit = 0;
        tones.forEach((pc, i) => (fit += weights[pc] * (i < 3 ? 1 : 0.4)));
        let score = fit / total;
        if (d === fallback) score += 0.15;
        if (b === 0 && d === 0) score += 0.1;
        if (d === prevDegree) score -= 0.25;
        if (score > bestScore) {
          bestScore = score;
          degree = d;
        }
      }
    }
    prevDegree = degree;

    const pcs = chordOnDegree(key, degree, style.chordSize);
    // The bass plays the root, so extended chords leave it out of the voicing.
    const upper = style.chordSize >= 4 ? pcs.slice(1) : pcs;
    const midis = voice(upper, 55, 67);
    for (const r of chordRhythm(style)) {
      out.push({ step: start + r.step, length: r.length, midis, name: chordName(pcs), root: pcs[0] });
    }
  }
  return out;
}

export function buildBass(chords: Chord[], drums: DrumHit[], style: StyleDef): Note[] {
  const out: Note[] = [];
  const low = style.id === "trap" ? 33 : 36;
  const bars = new Map<number, Chord>();
  for (const c of chords) {
    const bar = Math.floor(c.step / STEPS_PER_BAR);
    if (!bars.has(bar)) bars.set(bar, c);
  }
  for (const [bar, chord] of bars) {
    const start = bar * STEPS_PER_BAR;
    const midi = midiInOctave(chord.root, low);
    const kicks = drums
      .filter((d) => d.kind === "kick" && d.step >= start && d.step < start + STEPS_PER_BAR)
      .map((d) => d.step);
    const followKicks = (cap: number) => {
      if (kicks.length === 0) return [{ step: start, length: STEPS_PER_BAR }];
      return kicks.map((s, i) => {
        const next = i + 1 < kicks.length ? kicks[i + 1] : start + STEPS_PER_BAR;
        return { step: s, length: Math.max(1, Math.min(cap, next - s)) };
      });
    };
    let hits: { step: number; length: number }[];
    switch (style.id) {
      case "trap":
        hits = followKicks(8);
        break;
      case "boombap":
        hits = followKicks(4);
        break;
      case "house":
        hits = [2, 6, 10, 14].map((s) => ({ step: start + s, length: 1.5 }));
        break;
      default:
        hits = [
          { step: start, length: 6 },
          { step: start + 10, length: 4 },
        ];
    }
    for (const h of hits) out.push({ ...h, midi, velocity: 0.85 });
  }
  return out;
}
