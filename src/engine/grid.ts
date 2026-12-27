/** Finds the tempo and the beat behind a handful of taps or notes. */

export interface GridEvent {
  /** Seconds from the start of the recording. */
  time: number;
  /** How far off the beat this kind of event tends to land, in seconds. */
  slack: number;
  /** 0 to 1. Strong events are more likely to be on the beat, faint ones between beats. */
  accent: number;
  /** It comes so soon after another one that it could be the end of the same sound. */
  maybeTail?: boolean;
}

export interface Grid {
  bpm: number;
  /** The moment of step 0, in seconds from the start of the recording. */
  origin: number;
  /** For each event, whether it's only the end of the sound before it. */
  tails: boolean[];
}

/** How often an event lands on each 16th of a beat: beat, "e", "and", "a". */
const habit = (accent: number) => [0.75 * (0.4 + 1.2 * accent), 0.12, 0.42 * (1.6 - 1.2 * accent), 0.12];
/** People nearly always come in on a beat. Worth this much, as a log likelihood. */
const STARTS_ON_BEAT = 1.6;
/** A possible tail that lands off the grid is worth this much. On the grid it's a hit like any other. */
const TAIL = 0.3;
const SLOWEST = 62;
const FASTEST = 176;

/**
 * Tries every tempo and starting point, and keeps the one that makes the performance most
 * likely. A faster grid has a line near every event, but spreads its bets over more lines, so
 * it only wins when the playing needs it.
 */
export function findGrid(events: GridEvent[], fallbackBpm: number): Grid {
  const first = Math.min(...events.map((e) => e.time));
  if (events.length < 3) return { bpm: fallbackBpm, origin: first, tails: events.map(() => false) };

  const known = events.map((e) => {
    const h = habit(e.accent);
    const least = e.maybeTail ? TAIL : -Infinity;
    return { time: e.time, slack: e.slack, habit: h, total: h.reduce((a, b) => a + b, 0), least };
  });
  let best = { score: -Infinity, bpm: fallbackBpm, phase: first };
  const PHASES = 32;
  for (let bpm = SLOWEST; bpm <= FASTEST; bpm *= 1.004) {
    const beat = 60 / bpm;
    // People mostly play somewhere around 100.
    const prior = -0.5 * (Math.log2(bpm / 100) / 0.42) ** 2;
    for (let p = 0; p < PHASES; p++) {
      const phase = first + (p / PHASES) * beat;
      const starts = p === 0 ? STARTS_ON_BEAT : p === 1 || p === PHASES - 1 ? STARTS_ON_BEAT / 2 : 0;
      const score = prior + starts + fit(known, beat, phase);
      if (score > best.score) best = { score, bpm, phase };
    }
  }
  const { bpm, origin } = refine(events, best.bpm, best.phase);
  const tails = known.map((e) => explain(e, 60 / bpm, origin) < e.least);

  // Step 0 is the first beat with something on it. Anything just before it is a pickup.
  const sixteenth = 60 / bpm / 4;
  const steps = events.map((e) => Math.round((e.time - origin) / sixteenth));
  const onBeat = steps.filter((s) => s % 4 === 0);
  const start = onBeat.length ? Math.min(...onBeat) : Math.floor(Math.min(...steps) / 4) * 4;
  // A long lead-in before the first beat is not a pickup, it is the start.
  const earliest = Math.min(...steps);
  const zero = start - earliest > 4 ? Math.floor(earliest / 4) * 4 : start;
  return { bpm, origin: origin + zero * sixteenth, tails };
}

interface KnownEvent {
  time: number;
  slack: number;
  habit: number[];
  total: number;
  /** What the event is worth when the grid can't explain it. */
  least: number;
}

function fit(events: KnownEvent[], beat: number, phase: number): number {
  let total = 0;
  for (const e of events) total += Math.max(e.least, explain(e, beat, phase));
  return total;
}

/** How much likelier the grid makes one event than chance does, as a logarithm. */
function explain(e: KnownEvent, beat: number, phase: number): number {
  const sixteenth = beat / 4;
  const at = (e.time - phase) / sixteenth;
  const near = Math.round(at);
  let density = 0;
  for (let s = near - 1; s <= near + 1; s++) {
    const off = ((at - s) * sixteenth) / e.slack;
    density += e.habit[((s % 4) + 4) % 4] * Math.exp(-0.5 * off * off);
  }
  // Per second of music, with a floor so one stray event can't veto a tempo.
  return Math.log((density / e.slack + 0.6) / (e.total / beat));
}

/** Least-squares fit of the events to the grid, to take out the last bit of tempo error. */
function refine(events: GridEvent[], bpm: number, origin: number): { bpm: number; origin: number } {
  let b = bpm;
  let o = origin;
  for (let i = 0; i < 4; i++) {
    const sixteenth = 60 / b / 4;
    let n = 0;
    let ms = 0;
    let mt = 0;
    const points = events.map((e) => {
      const step = Math.round((e.time - o) / sixteenth);
      const off = (e.time - o - step * sixteenth) / e.slack;
      const w = 1 / (1 + off * off) / e.slack ** 2;
      n += w;
      ms += w * step;
      mt += w * e.time;
      return { step, time: e.time, w };
    });
    ms /= n;
    mt /= n;
    let num = 0;
    let den = 0;
    for (const p of points) {
      num += p.w * (p.step - ms) * (p.time - mt);
      den += p.w * (p.step - ms) ** 2;
    }
    if (den <= 0) break;
    const nb = 60 / ((num / den) * 4);
    if (!Number.isFinite(nb) || Math.abs(nb / b - 1) > 0.04) break;
    b = nb;
    o = mt - (num / den) * ms;
  }
  return { bpm: b, origin: o };
}
