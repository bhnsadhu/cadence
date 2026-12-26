import type { Key, Mode, Note } from "./types";
import { chordOnDegree, isDiminished } from "./theory";

/** How well a melody note sits on a chord, by its distance above the root. */
const ON_MAJOR = [1, -1, 0.6, -0.6, 1, -0.7, 0.1, 1, -0.6, 0.4, 0.7, 0.75];
const ON_MINOR = [1, -1, 0.6, 1, -1, 0.45, -0.6, 1, -0.5, 0.2, 0.8, -0.5];

/**
 * Where a chord likes to go next, as [from][to]. 0 is neutral. These are the moves behind most
 * pop, soul and house: fifths falling, the pull of five to one, steps in the bass.
 */
const MOVES: Record<Mode, number[][]> = {
  major: [
    //  I     ii    iii   IV    V     vi    vii
    [-0.6, 0.15, 0.1, 0.3, 0.2, 0.35, -1], // I
    [0.05, -0.6, 0.1, 0, 0.45, 0, -1], // ii
    [-0.1, 0.05, -0.6, 0.25, 0, 0.4, -1], // iii
    [0.2, 0.15, 0.25, -0.6, 0.3, 0.1, -1], // IV
    [0.35, -0.2, 0.05, 0.05, -0.6, 0.3, -1], // V
    [0, 0.3, 0.1, 0.35, 0.15, -0.6, -1], // vi
    [0, 0, 0, 0, 0, 0, -1],
  ],
  minor: [
    //  i     ii    III   iv    v     VI    VII
    [-0.6, -1, 0.2, 0.25, 0.05, 0.4, 0.25], // i
    [0, -1, 0, 0, 0, 0, 0],
    [0.05, -1, -0.6, 0.15, 0, 0.3, 0.3], // III
    [0.2, -1, 0.05, -0.6, 0.25, 0.15, 0.35], // iv
    [0.35, -1, 0, 0.05, -0.6, 0.3, 0], // v
    [0.15, -1, 0.25, 0.2, 0.1, -0.6, 0.4], // VI
    [0.35, -1, 0.35, 0, 0.05, 0.25, -0.6], // VII
  ],
};

export interface Slot {
  step: number;
  length: number;
}

/**
 * Picks a chord for every slot, all at once, so that each fits the melody above it, leads into the
 * next, and the last leads back to the first. `habit` is what the style would play by itself.
 */
export function chooseChords(melody: Pick<Note, "step" | "length" | "midi">[], slots: Slot[], key: Key, habit: number[]): number[] {
  const usable = [0, 1, 2, 3, 4, 5, 6].filter((d) => !isDiminished(key, d));
  const fits = slots.map((slot) => {
    const under = melody
      .map((n) => ({ n, shared: Math.min(slot.step + slot.length, n.step + n.length) - Math.max(slot.step, n.step) }))
      .filter((o) => o.shared > 0);
    return usable.map((d) => {
      const pcs = chordOnDegree(key, d, 3);
      const table = (pcs[1] - pcs[0] + 12) % 12 === 3 ? ON_MINOR : ON_MAJOR;
      let sum = 0;
      let total = 0;
      for (const { n, shared } of under) {
        const at = n.step - slot.step;
        const weight = shared * (at === 0 ? 1.8 : at > 0 && at % 4 === 0 ? 1.4 : 1);
        sum += weight * table[(((Math.round(n.midi) - pcs[0]) % 12) + 12) % 12];
        total += weight;
      }
      return total > 0 ? sum / total : 0;
    });
  });

  // Try every starting chord, so the way home from the last chord counts too.
  const moves = MOVES[key.mode];
  let best: number[] = [];
  let bestScore = -Infinity;
  usable.forEach((_, start) => {
    let score = usable.map((_, i) => (i === start ? local(0, i) : -Infinity));
    const back: number[][] = [];
    for (let s = 1; s < slots.length; s++) {
      const from: number[] = [];
      score = usable.map((d, i) => {
        let top = -Infinity;
        usable.forEach((p, j) => {
          const v = score[j] + moves[p][d];
          if (v > top) {
            top = v;
            from[i] = j;
          }
        });
        return top + local(s, i);
      });
      back.push(from);
    }
    usable.forEach((d, i) => {
      const total = score[i] + (slots.length > 1 ? moves[d][usable[start]] : 0);
      if (total <= bestScore) return;
      bestScore = total;
      let at = i;
      best = [d];
      for (let s = back.length - 1; s >= 0; s--) {
        at = back[s][at];
        best.unshift(usable[at]);
      }
    });
  });
  return best;

  function local(slot: number, i: number): number {
    const usual = habit.length > 0 && habit[slot % habit.length] === usable[i] ? 0.3 : 0;
    const home = slot === 0 && usable[i] === 0 ? 0.12 : 0;
    return 1.7 * fits[slot][i] + usual + home;
  }
}
