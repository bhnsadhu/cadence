import type { Chord, DrumHit, DrumKind, Heard, KitKind, Note, RowId, Song } from "../engine/types";
import { STEPS_PER_BAR } from "../engine/types";
import { endX, pitchY, rowOf, stepX, type Layout } from "./layout";

/**
 * The score. A hum is a line, a tap is a dot, and the same drawing code serves the
 * recording, the moment it snaps to the beat, the editor and the shared clip.
 */
export type Pen = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface Look {
  yours: string;
  added: string;
  /** Colour of the empty steps, and how strong they are. */
  grid: string;
  gridAlpha: number;
}

const FONT = "Cadence, system-ui, sans-serif";
const SIZE: Record<KitKind, number> = { kick: 1, snare: 0.78, hat: 0.42, openhat: 0.62 };
const sizeOf = (kind: DrumKind) => SIZE[kind as KitKind] ?? 0.7;
/** Open and closed hats share a row. Everything else has its own. */
export const rowFor = (kind: DrumKind): RowId => (kind === "openhat" ? "hat" : kind);

export const lineWidth = (L: Layout) => Math.max(4, L.dot * 0.56);
const bassWidth = (L: Layout) => Math.max(6, L.dot * 0.95);

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};
/** Lands a little past the mark and settles, the way a magnet closes. */
const snapEase = (t: number) => {
  const x = clamp01(t) - 1;
  return 1 + 2.4 * x * x * x + 1.4 * x * x;
};

function disc(g: Pen, x: number, y: number, r: number) {
  if (r <= 0) return;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

/** Seconds since something at `step` last sounded, or null if it hasn't yet. */
function sinceHit(now: number | null, step: number, total: number, stepSeconds: number): number | null {
  if (now === null || now < step) return null;
  return ((now - step) % total) * stepSeconds;
}

const kickback = (since: number | null, decay: number) => (since === null ? 0 : Math.exp(-since / decay));

export interface BeatFrame {
  /** Steps since the beat started, counting on through every loop. Null when stopped. */
  now: number | null;
  stepSeconds: number;
  /** Seconds since Cadence's parts started to appear. Leave out to show everything. */
  revealed?: number;
  look: Look;
  /** Rows that are switched off are drawn faint. */
  quiet?: ReadonlySet<RowId>;
  /** Rows played only with the user's own sounds. All of it counts as theirs. */
  mine?: ReadonlySet<RowId>;
}

/** The first place each heard note or tap landed. Later ones are repeats that fill the loop. */
function firstPlaced<T extends { from?: number; step: number }>(events: readonly T[]): Map<number, T> {
  const first = new Map<number, T>();
  for (const e of events) if (e.from !== undefined && !first.has(e.from)) first.set(e.from, e);
  return first;
}

export function drawBeat(g: Pen, L: Layout, song: Song, f: BeatFrame) {
  const total = song.bars * STEPS_PER_BAR;
  const { look, now, stepSeconds } = f;
  const grown = (e: { step: number; from?: number }, first: Map<number, unknown>) => {
    if (f.revealed === undefined || (e.from !== undefined && first.get(e.from) === e)) return 1;
    return snapEase((f.revealed - (e.step / total) * 0.45) / 0.32);
  };
  const strength = (row: RowId) => (f.quiet?.has(row) ? 0.22 : 1);
  const lookOf = (row: RowId): Look => (f.mine?.has(row) ? { ...look, added: look.yours } : look);

  drawGrid(g, L, now === null ? null : now % total, look);

  // Bass
  const bassRow = rowOf(L, "bass");
  if (bassRow) {
    g.globalAlpha = strength("bass");
    const none = new Map<number, unknown>();
    for (const n of song.bass) {
      const k = grown(n, none);
      if (k <= 0) continue;
      const kick = kickback(sinceHit(now, n.step, total, stepSeconds), 0.16);
      const x0 = stepX(L, n.step);
      const y = pitchY(bassRow, L.bass, n.midi);
      g.strokeStyle = n.yours ? look.yours : lookOf("bass").added;
      g.lineCap = "round";
      g.lineWidth = bassWidth(L) * Math.min(1, k) * (1 + 0.35 * kick);
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(lerp(x0, endX(L, n.step + n.length), clamp01(k)), y);
      g.stroke();
    }
  }

  drawChords(g, L, song.chords, { ...f, look: lookOf("chords") }, total, strength("chords"));

  // Taps
  const firstHits = firstPlaced(song.drums);
  for (const h of song.drums) {
    const row = rowOf(L, rowFor(h.kind));
    if (!row) continue;
    g.globalAlpha = strength(row.id);
    const k = grown(h, firstHits);
    drawHit(g, stepX(L, h.step), row.mid, h, L.dot * k * (1 + 0.4 * kickback(sinceHit(now, h.step, total, stepSeconds), 0.1)), lookOf(row.id));
  }
  g.globalAlpha = 1;

  // The tune
  const row = rowOf(L, "melody");
  if (row && song.melody.length) {
    g.globalAlpha = strength("melody");
    const first = firstPlaced(song.melody);
    drawTune(g, L, song.melody, (n) => grown(n, first), lookOf("melody"), now === null ? null : now % total);
    g.globalAlpha = 1;
  }
}

export function drawHit(g: Pen, x: number, y: number, h: Pick<DrumHit, "kind" | "velocity" | "yours">, unit: number, look: Look) {
  const r = unit * sizeOf(h.kind) * (0.72 + 0.28 * h.velocity);
  if (r <= 0) return;
  g.fillStyle = g.strokeStyle = h.yours ? look.yours : look.added;
  // Too small for a hole while it is still growing.
  if (h.kind === "openhat" && r > 2) {
    g.lineWidth = Math.max(1.5, r * 0.42);
    g.beginPath();
    g.arc(x, y, r - g.lineWidth / 2, 0, Math.PI * 2);
    g.stroke();
  } else disc(g, x, y, r);
}

/** Empty steps are small dots, waiting to become hits. They swell as the beat passes. */
export function drawGrid(g: Pen, L: Layout, at: number | null, look: Look, alpha = 1) {
  g.fillStyle = look.grid;
  g.globalAlpha = look.gridAlpha * alpha;
  const base = Math.max(1.1, Math.min(2, L.step * 0.075));
  for (const row of L.rows) {
    if (row.id === "melody" || row.id === "chords" || row.id === "bass") continue;
    for (let s = 0; s < L.bars * STEPS_PER_BAR; s++) {
      const near = at === null ? 0 : Math.exp(-(((s - at) / 0.75) ** 2));
      disc(g, stepX(L, s), row.mid, base * (s % 4 === 0 ? 1.5 : 1) * (1 + 1.5 * near));
    }
  }
  g.globalAlpha = 1;
}

function drawChords(g: Pen, L: Layout, chords: Chord[], f: BeatFrame, total: number, alpha: number) {
  const row = rowOf(L, "chords");
  if (!row || chords.length === 0) return;
  // Named once at the start of each bar and wherever the chord changes, not for every time it is struck.
  const barOf = (c: Chord) => Math.floor(c.step / STEPS_PER_BAR);
  const named = chords.filter((c, i) => i === 0 || c.name !== chords[i - 1].name || barOf(c) !== barOf(chords[i - 1]));
  const size = nameSize(g, L, named, Math.min(row.height * 0.4, L.step * 3.4, 44));
  const thin = Math.max(1.5, Math.min(4, L.dot * 0.2));
  const gap = thin * 2.1;
  // The names on top of their lines, centred in the row as one block.
  const bottom = row.mid + (5 * gap + size * 0.84) / 2;
  g.globalAlpha = alpha;
  g.lineCap = "round";
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  for (const c of chords) {
    const k = f.revealed === undefined ? 1 : snapEase((f.revealed - (c.step / total) * 0.45) / 0.32);
    if (k <= 0) continue;
    const kick = kickback(sinceHit(f.now, c.step, total, f.stepSeconds), 0.2);
    g.fillStyle = g.strokeStyle = c.yours ? f.look.yours : f.look.added;
    const x0 = stepX(L, c.step);
    const x1 = lerp(x0, endX(L, c.step + c.length), clamp01(k));
    g.lineWidth = thin * Math.min(1, k) * (1 + 0.6 * kick);
    c.midis.forEach((_, i) => {
      const y = bottom - i * gap;
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(x1, y);
      g.stroke();
    });
    if (named.includes(c)) drawChordName(g, c.name, stepX(L, c.step) - L.dot * 0.4, bottom - 5 * gap - size * 0.12, size);
  }
  g.globalAlpha = 1;
}

/** One size for all the names, small enough that none runs into the next. */
function nameSize(g: Pen, L: Layout, named: Chord[], most: number): number {
  let size = most;
  named.forEach((c, i) => {
    const next = named[i + 1];
    const room = (next ? stepX(L, next.step) : endX(L, L.bars * STEPS_PER_BAR)) - stepX(L, c.step) - L.step * 0.6;
    g.font = `600 100px ${FONT}`;
    size = Math.min(size, (room / g.measureText(c.name).width) * 100);
  });
  return size;
}

/** Takes a chord name apart: its letter, the flat or sharp that belongs up in the corner, and the rest. */
export function splitName(name: string): { letter: string; accidental: "" | "b" | "#"; rest: string } {
  const m = /^([A-G])(b|#)?(.*)$/.exec(name);
  return m ? { letter: m[1], accidental: (m[2] ?? "") as "" | "b" | "#", rest: m[3] } : { letter: name, accidental: "", rest: "" };
}

export function drawChordName(g: Pen, name: string, x: number, y: number, size: number) {
  const { letter, accidental, rest } = splitName(name);
  const write = (text: string, px: number, rise: number) => {
    if (!text) return;
    g.font = `600 ${px}px ${FONT}`;
    g.fillText(text, x, y - rise);
    x += g.measureText(text).width;
  };
  write(letter, size, 0);
  write(accidental, size * 0.7, size * 0.3);
  x += size * 0.02;
  write(rest, size, 0);
}

/** Notes that run into each other are one line that bends. A rest, or the same note again, breaks it. */
function phrases(notes: Note[]): Note[][] {
  const out: Note[][] = [];
  for (const n of notes) {
    const last = out.at(-1)?.at(-1);
    if (last && Math.abs(last.step + last.length - n.step) < 0.01 && last.midi !== n.midi) out.at(-1)!.push(n);
    else out.push([n]);
  }
  return out;
}

function drawTune(g: Pen, L: Layout, notes: Note[], grown: (n: Note) => number, look: Look, at: number | null) {
  const row = rowOf(L, "melody")!;
  const w = lineWidth(L);
  const y = (n: Note) => pitchY(row, L.melody, n.midi);
  g.lineCap = g.lineJoin = "round";
  for (const phrase of phrases(notes)) {
    const k = grown(phrase[0]);
    if (k <= 0) continue;
    g.strokeStyle = phrase[0].yours ? look.yours : look.added;
    g.lineWidth = w * Math.min(1.2, k);
    g.beginPath();
    g.moveTo(stepX(L, phrase[0].step), y(phrase[0]));
    phrase.forEach((n, i) => {
      const next = phrase[i + 1];
      if (!next) return g.lineTo(endX(L, n.step + n.length), y(n));
      const x1 = stepX(L, next.step);
      const x0 = Math.max(stepX(L, n.step), x1 - L.step * 0.85);
      g.lineTo(x0, y(n));
      g.bezierCurveTo((x0 + x1) / 2, y(n), (x0 + x1) / 2, y(next), x1, y(next));
    });
    g.stroke();
  }
  if (at === null) return;
  // The voice rides the line.
  const on = notes.find((n) => at >= n.step && at < n.step + n.length);
  if (!on || grown(on) <= 0) return;
  g.fillStyle = on.yours ? look.yours : look.added;
  const next = notes.find((n) => Math.abs(n.step - on.step - on.length) < 0.01);
  const bend = next && next.midi !== on.midi ? smooth((at - (next.step - 0.85)) / 0.85) : 0;
  disc(g, Math.min(stepX(L, at), next ? Infinity : endX(L, on.step + on.length)), lerp(y(on), next ? y(next) : 0, bend), w * 1.25);
}

/** How a recording is laid out before it has a beat: time from left to right, pitch up and down. */
export interface RawView {
  left: number;
  /** Pixels per second. */
  second: number;
  /** The moment at the left edge. */
  start: number;
  mid: number;
  midi: number;
  semitone: number;
  dotY: number;
  dot: number;
  line: number;
}

const rawX = (R: RawView, t: number) => R.left + (t - R.start) * R.second;
const rawY = (R: RawView, midi: number) => R.mid - Math.max(-14, Math.min(14, midi - R.midi)) * R.semitone;

/** Takes the shake out of the pitch, for the eye only. */
export function steady(line: Heard["line"]): Heard["line"] {
  return line.map((f, i) => {
    if (f.midi === null) return f;
    let sum = 0;
    let level = 0;
    let n = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(line.length - 1, i + 3); j++) {
      const m = line[j].midi;
      if (m === null || Math.abs(m - f.midi) > 1.5) continue;
      sum += m;
      level += line[j].level;
      n++;
    }
    return { midi: sum / n, level: level / n };
  });
}

const voiceWidth = (R: RawView, level: number, loudest: number) => R.line * (0.35 + 0.65 * Math.min(1, level / loudest) ** 0.7);

/** The recording as it happens, up to `t` seconds in. */
export function drawRaw(g: Pen, R: RawView, heard: Pick<Heard, "hits" | "line">, t: number, color: string) {
  const loudest = Math.max(1e-6, ...heard.line.map((f) => f.level));
  g.strokeStyle = g.fillStyle = color;
  g.lineCap = "round";
  const last = Math.min(heard.line.length - 1, Math.floor(t * 100));
  for (let i = 1; i <= last; i++) {
    const a = heard.line[i - 1];
    const b = heard.line[i];
    if (a.midi === null || b.midi === null) continue;
    g.lineWidth = voiceWidth(R, b.level, loudest);
    g.beginPath();
    g.moveTo(rawX(R, (i - 1) / 100), rawY(R, a.midi));
    g.lineTo(rawX(R, i / 100), rawY(R, b.midi));
    g.stroke();
  }
  for (const h of heard.hits) {
    const since = t - h.time;
    if (since < 0) continue;
    disc(g, rawX(R, h.time), R.dotY, R.dot * SIZE_RAW(h.velocity) * (1 + 0.7 * Math.exp(-since / 0.09)));
  }
}

const SIZE_RAW = (velocity: number) => 0.45 + 0.4 * velocity;

/**
 * The snap. The wobbly line straightens and the dots slide onto the beat, from left to right.
 * At p = 0 this is the recording, at p = 1 it is the user's own part of the score.
 */
export function drawSnap(g: Pen, R: RawView, L: Layout, heard: Heard, song: Song, p: number, look: Look) {
  const SPREAD = 0.45;
  const local = (x: number) => snapEase((p - SPREAD * clamp01((x - L.left) / (L.width - L.left))) / (1 - SPREAD));
  const fade = (x: number) => 1 - smooth((p - SPREAD * clamp01((x - L.left) / (L.width - L.left))) / 0.3);
  drawGrid(g, L, null, look, smooth(p * 1.6));

  const row = rowOf(L, "melody");
  const notes = firstPlaced(song.melody);
  const loudest = Math.max(1e-6, ...heard.line.map((f) => f.level));
  g.lineCap = "round";
  g.strokeStyle = g.fillStyle = look.yours;
  if (row) {
    const w = lineWidth(L);
    // Notes that run into each other are one part. The line comes apart between parts.
    const part: number[] = [];
    heard.notes.forEach((_, i) => {
      const last = notes.get(i - 1);
      const n = notes.get(i);
      part.push(i > 0 && last && n && Math.abs(last.step + last.length - n.step) < 0.01 && last.midi !== n.midi ? part[i - 1] : i);
    });
    const startOf = (i: number, n: Note) => ({ x: stepX(L, n.step), y: pitchY(row, L.melody, n.midi), part: part[i] });
    const endOf = (i: number, n: Note) => ({ x: endX(L, n.step + n.length), y: pitchY(row, L.melody, n.midi), part: part[i] });
    /** Where a moment of the voice belongs in the score. Null when it became nothing. */
    const target = (t: number): { x: number; y: number; part: number } | null => {
      const k = heard.notes.findIndex((n) => t >= n.start && t <= n.end);
      if (k >= 0) {
        const n = notes.get(k);
        if (!n) return null;
        const at = (t - heard.notes[k].start) / (heard.notes[k].end - heard.notes[k].start);
        return { ...startOf(k, n), x: lerp(stepX(L, n.step), endX(L, n.step + n.length), at) };
      }
      const next = heard.notes.findIndex((n) => n.start > t);
      const last = next < 0 ? heard.notes.length - 1 : next - 1;
      const a = notes.get(last);
      const b = notes.get(next);
      const since = last < 0 ? Infinity : t - heard.notes[last].end;
      const until = next < 0 ? Infinity : heard.notes[next].start - t;
      if (a && b && part[last] === part[next]) {
        const at = since / (since + until);
        const from = endOf(last, a);
        const to = startOf(next, b);
        return { x: lerp(from.x, to.x, at), y: lerp(from.y, to.y, smooth(at)), part: part[last] };
      }
      // The scoop into a note and the sigh after it are drawn into the note.
      if (b && until < 0.14 && until <= since) return startOf(next, b);
      if (a && since < 0.18) return endOf(last, a);
      return null;
    };
    let prev: { x: number; y: number; part: number } | null = null;
    heard.line.forEach((f, i) => {
      if (f.midi === null) {
        prev = null;
        return;
      }
      const x = rawX(R, i / 100);
      const y = rawY(R, f.midi);
      const to = target(i / 100);
      const k = local(x);
      const here = to ? { x: lerp(x, to.x, k), y: lerp(y, to.y, k), part: to.part } : { x, y, part: -1 };
      let wide = lerp(voiceWidth(R, f.level, loudest), w, clamp01(k));
      if (!to) wide *= fade(x);
      if (prev && prev.part !== here.part) wide *= 1 - smooth(k * 1.6);
      // A width of zero would be ignored, and the last one used again.
      if (prev && wide > 0.15) {
        g.lineWidth = wide;
        g.beginPath();
        g.moveTo(prev.x, prev.y);
        g.lineTo(here.x, here.y);
        g.stroke();
      }
      prev = here;
    });
  }

  const hits = firstPlaced(song.drums);
  heard.hits.forEach((h, i) => {
    const x = rawX(R, h.time);
    const to = hits.get(i);
    const from = R.dot * SIZE_RAW(h.velocity);
    if (!to) return disc(g, x, R.dotY, from * fade(x));
    const lane = rowOf(L, rowFor(to.kind));
    if (!lane) return;
    const k = local(x);
    disc(g, lerp(x, stepX(L, to.step), k), lerp(R.dotY, lane.mid, k), lerp(from, L.dot * sizeOf(to.kind) * (0.72 + 0.28 * to.velocity), clamp01(k)));
  });
}
