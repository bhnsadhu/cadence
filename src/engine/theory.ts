import type { Key, Mode, Note } from "./types";

const SHARPS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const FLATS = ["C", "Db", "D", "Eb", "E", "F", "Gb", "G", "Ab", "A", "Bb", "B"];
/** Major keys that are written with flats. A minor key is written like the major key it shares. */
const FLAT_KEYS = [5, 10, 3, 8, 1];

/** The name musicians would write in this key: Bb in F major, A# in B major. */
export function noteName(pitchClass: number, key: Key): string {
  const major = key.mode === "major" ? key.tonic : (key.tonic + 3) % 12;
  return (FLAT_KEYS.includes(major) ? FLATS : SHARPS)[((pitchClass % 12) + 12) % 12];
}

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
  return `${noteName(key.tonic, key)} ${key.mode}`;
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

export function chordName(pcs: number[], key: Key): string {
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
  return noteName(root, key) + q;
}

/**
 * Places a chord on the keyboard so the hands move as little as possible from the last one.
 * The first chord sits around `centre`.
 */
export function voiceChord(pcs: number[], previous: number[] | null, centre: number): number[] {
  let best: number[] = [];
  let bestCost = Infinity;
  for (let low = centre - 12; low <= centre + 3; low++) {
    if (!pcs.includes(((low % 12) + 12) % 12)) continue;
    // Stack the other notes upward from the lowest one.
    const notes = pcs.map((pc) => midiInOctave(pc, low)).sort((a, b) => a - b);
    const middle = notes.reduce((s, m) => s + m, 0) / notes.length;
    let cost = Math.abs(middle - centre) * 0.5;
    // Two notes a semitone apart at the bottom sound like a mistake.
    if (notes[1] - notes[0] < 2) cost += 4;
    if (previous) for (const m of notes) cost += Math.min(...previous.map((p) => Math.abs(p - m)));
    if (cost < bestCost) {
      bestCost = cost;
      best = notes;
    }
  }
  return best;
}

export function midiInOctave(pc: number, low: number): number {
  return low + ((pc - low) % 12 + 12) % 12;
}
