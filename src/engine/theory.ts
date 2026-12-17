import type { Key, Mode, Note } from "./types";

export const NOTE_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"];

const SCALES: Record<Mode, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
};

// Krumhansl-Kessler key profiles.
const PROFILES: Record<Mode, number[]> = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

export function scalePitchClasses(key: Key): number[] {
  return SCALES[key.mode].map((i) => (i + key.tonic) % 12);
}

export function keyName(key: Key): string {
  return `${NOTE_NAMES[key.tonic]} ${key.mode}`;
}

function correlation(a: number[], b: number[]): number {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** Best-fitting key for a set of notes, weighted by note length. Midi may be fractional. */
export function detectKey(notes: Pick<Note, "midi" | "length">[]): Key | null {
  if (notes.length === 0) return null;
  const hist = new Array(12).fill(0);
  for (const n of notes) hist[((Math.round(n.midi) % 12) + 12) % 12] += n.length;
  let best: Key = { tonic: 0, mode: "major" };
  let bestScore = -Infinity;
  for (const mode of ["minor", "major"] as Mode[]) {
    for (let tonic = 0; tonic < 12; tonic++) {
      const rotated = PROFILES[mode].map((_, i) => PROFILES[mode][(i - tonic + 12) % 12]);
      const score = correlation(hist, rotated);
      if (score > bestScore + 1e-9) {
        bestScore = score;
        best = { tonic, mode };
      }
    }
  }
  return best;
}

/** Moves a (possibly fractional) midi note to the nearest note in the key. */
export function snapToKey(midi: number, key: Key): number {
  const pcs = scalePitchClasses(key);
  let best = Math.round(midi);
  let bestDist = Infinity;
  for (let m = Math.floor(midi) - 2; m <= Math.ceil(midi) + 2; m++) {
    if (!pcs.includes(((m % 12) + 12) % 12)) continue;
    const d = Math.abs(m - midi);
    if (d < bestDist - 1e-9) {
      bestDist = d;
      best = m;
    }
  }
  return best;
}

/**
 * Pitch classes of the chord built on a scale degree (0-based), stacking thirds.
 * size 3 = triad, 4 = seventh, 5 = ninth.
 */
export function chordOnDegree(key: Key, degree: number, size: number): number[] {
  const pcs = scalePitchClasses(key);
  const out: number[] = [];
  for (let i = 0; i < size; i++) out.push(pcs[(degree + i * 2) % 7]);
  return out;
}

/** True when the triad on this degree is diminished, which sounds wrong in most beats. */
export function isDiminished(key: Key, degree: number): boolean {
  const [r, , f] = chordOnDegree(key, degree, 3);
  return (f - r + 12) % 12 === 6;
}

export function chordName(pcs: number[]): string {
  const root = pcs[0];
  const iv = pcs.map((p) => (p - root + 12) % 12);
  const third = iv[1];
  const fifth = iv[2];
  const seventh = iv[3];
  let q = "";
  if (third === 3 && fifth === 6) q = "dim";
  else if (third === 3) q = "m";
  if (seventh === 11) q += q === "m" ? "(maj7)" : "maj7";
  else if (seventh === 10) q += q === "dim" ? "" : "7";
  if (third === 3 && fifth === 6 && seventh === 10) q = "m7b5";
  if (iv.length >= 5) q = q.replace("7", "9");
  return NOTE_NAMES[root] + q;
}

/** Places pitch classes in a midi window, giving a close voicing. */
export function voice(pcs: number[], low: number, high: number): number[] {
  return pcs
    .map((pc) => {
      let m = low + ((pc - low) % 12 + 12) % 12;
      if (m > high) m -= 12;
      return m;
    })
    .sort((a, b) => a - b);
}

export function midiInOctave(pc: number, low: number): number {
  return low + ((pc - low) % 12 + 12) % 12;
}
