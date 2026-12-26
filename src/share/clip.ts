import { lengthOf, songOf } from "../engine/beat";
import { STEPS_PER_BAR } from "../engine/types";
import { unswung } from "../audio/plan";
import { drawRaw, drawSnap, steady, type Pen } from "../score/draw";
import type { Layout } from "../score/layout";
import { FIELD, STAGE } from "../score/palette";
import { drawScore, middlePitch, ON_STAGE, rawIn, scoreIn } from "../score/scenes";
import type { Box } from "../score/stage";
import { sentenceOf, type Story } from "./story";

/** Upright, the way phones are held. Everything is laid out on this many pixels and scaled from there. */
export const WIDTH = 1080;
export const HEIGHT = 1920;

/** Apps put their own buttons and captions over the top, the bottom and the right edge. */
const WORDS: Box = { x: 72, y: 312, width: 936, height: 660 };
/** The score sits on this line and grows up from it, into the room the words leave. */
const FLOOR = 1590;
const BIGGEST = 232;
const FONT = "Cadence, system-ui, sans-serif";

interface Placed {
  text: string;
  after: string;
  word: number | null;
  x: number;
  y: number;
  width: number;
}

/** Everything about a clip that stays the same from picture to picture. */
export interface Film {
  story: Story;
  size: number;
  tokens: Placed[];
  /** Where the score goes. */
  box: Box;
  /** The whole loop at once, for the snap. */
  whole: Layout;
  /** The score as it plays, two bars at a time. */
  score: Layout;
  pages: number;
  line: Story["heard"]["line"];
  middle: number;
}

/** Far enough for the next two bars to start off the screen. */
const FOLD = 90;

export function film(g: Pen, story: Story): Film {
  const song = songOf(story.beat);
  const pages = Math.max(1, song.bars / 2);
  const text = setText(g, sentenceOf(story), WORDS);
  const height = Math.min(660, FLOOR - Math.max(...text.tokens.map((w) => w.y)) - 110);
  const box = { x: WORDS.x, y: FLOOR - height, width: WORDS.width, height };
  const options = { labels: 0, edge: 0, onlyUsed: true };
  return {
    story,
    ...text,
    box,
    whole: scoreIn(box, story.beat, options),
    score: scoreIn(box, story.beat, { ...options, fold: FOLD }),
    pages,
    line: steady(story.heard.line),
    middle: middlePitch(story.heard.line),
  };
}

type Piece = ReturnType<typeof sentenceOf>[number];

/** Sets the sentence as big as the box allows: each thing on its own line, or run on when there are many. */
function setText(g: Pen, words: Piece[], box: Box): { size: number; tokens: Placed[] } {
  g.save();
  // An article, and the "and" before it, never end a line.
  const units: Piece[][] = [];
  let loose = false;
  for (const w of words) {
    if (loose) units.at(-1)!.push(w);
    else units.push([w]);
    loose = /^(a|an|and)$/.test(w.text);
  }
  const listed = fit(g, units, box, true);
  const flowing = fit(g, units, box, false);
  g.restore();
  return listed.size >= flowing.size * 0.8 ? listed : flowing;
}

function fit(g: Pen, units: Piece[][], box: Box, listed: boolean): { size: number; tokens: Placed[] } {
  for (let size = BIGGEST; ; size -= 4) {
    g.font = `600 ${size}px ${FONT}`;
    tighten(g, size);
    const space = size * 0.22;
    const lead = size * 1.02;
    const tokens: Placed[] = [];
    let x = 0;
    let y = 0;
    let fits = true;
    let last: number | null = null;
    for (const unit of units) {
      const wide = unit.map((w) => ({ ...w, width: g.measureText(w.text).width, all: g.measureText(w.text).width + g.measureText(w.after).width }));
      const all = wide.reduce((s, w) => s + w.all + space, -space);
      const thing = unit.at(-1)!.word;
      if (x > 0 && (x + all > box.width || (listed && thing !== null && thing !== last))) {
        x = 0;
        y += lead;
      }
      last = thing;
      fits &&= all <= box.width;
      for (const w of wide) {
        tokens.push({ text: w.text, after: w.after, word: w.word, x: box.x + x, y: box.y + y + size * 0.8, width: w.width });
        x += w.all + space;
      }
    }
    if ((fits && y + size <= box.height) || size <= 48) return { size, tokens };
  }
}

/** Big type wants its letters closer together. Older browsers can't, and draw it a little wider. */
function tighten(g: Pen, size: number) {
  if ("letterSpacing" in g) (g as CanvasRenderingContext2D).letterSpacing = `${-0.04 * size}px`;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Shoots a little past its size and settles. */
const pop = (t: number) => {
  const x = clamp01(t) - 1;
  return 1 + 2.7 * x * x * x + 1.7 * x * x;
};

/** Seconds since the last of these moments, or null when none has come yet. */
function since(moments: number[], t: number): number | null {
  let last: number | null = null;
  for (const m of moments) {
    if (m > t) break;
    last = m;
  }
  return last === null ? null : t - last;
}

/** Draws the clip as it is `t` seconds in. The same `t` always gives the same picture. */
export function drawClip(g: Pen, f: Film, t: number) {
  const { story } = f;
  const { beat, snapAt, dropAt, endAt } = story;
  const dropped = t >= dropAt;
  g.save();
  g.globalAlpha = 1;
  g.fillStyle = dropped ? FIELD[beat.style] : STAGE;
  g.fillRect(0, 0, WIDTH, HEIGHT);
  wordmark(g, dropped ? "#000" : "#fff");
  if (t >= endAt) {
    ending(g, t - endAt);
    g.restore();
    return;
  }
  drawWords(g, f, t);
  if (dropped) drawPlaying(g, f, t - dropAt);
  else {
    const start = Math.max(0, Math.min(...story.heard.hits.map((h) => h.time), ...story.heard.notes.map((n) => n.start)) - 0.05);
    const raw = rawIn(f.box, start, Math.max(1.6, snapAt - start), f.middle);
    const heard = { ...story.heard, line: f.line };
    if (t < snapAt) drawRaw(g, raw, heard, t, "#fff");
    else drawSnap(g, raw, f.whole, heard, story.snapped, (t - snapAt) / (dropAt - snapAt), ON_STAGE);
  }
  g.restore();
}

function drawPlaying(g: Pen, f: Film, since: number) {
  const { beat, has } = f.story;
  const song = songOf(beat);
  const stepSeconds = 60 / song.bpm / 4;
  const total = lengthOf(song);
  const now = unswung(since / stepSeconds, song.swing);
  const page = Math.floor((now % total) / (STEPS_PER_BAR * 2)) % f.pages;
  g.save();
  if (page > 0) g.translate(-page * (STEPS_PER_BAR * 2 * f.score.step + 2 * f.score.gutter + FOLD), 0);
  drawScore(g, f.score, beat, { now, revealed: since < 1.4 ? since : undefined, hasOwn: has.size > 0 });
  g.restore();
}

function drawWords(g: Pen, f: Film, t: number) {
  const { story, size, tokens } = f;
  g.save();
  g.font = `600 ${size}px ${FONT}`;
  tighten(g, size);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillStyle = "#fff";
  for (const w of tokens) {
    const beats = w.word === null ? null : story.words[w.word].beats;
    const ago = beats && since(beats, t);
    if (beats && ago === null) {
      // Not heard yet: a blank to fill in.
      g.globalAlpha = 0.3;
      g.beginPath();
      g.roundRect(w.x + size * 0.02, w.y - size * 0.02, w.width - size * 0.06, size * 0.1, size * 0.05);
      g.fill();
      g.globalAlpha = 1;
    } else {
      const first = beats ? pop((t - beats[0]) / 0.22) : 1;
      const again = ago === null ? 0 : 0.09 * Math.exp(-ago / 0.1);
      const k = first * (1 + (beats && t - beats[0] > 0.22 ? again : 0));
      g.save();
      const cx = w.x + w.width / 2;
      const cy = w.y - size * 0.3;
      g.translate(cx, cy);
      g.scale(k, k);
      g.fillText(w.text, w.x - cx, w.y - cy);
      g.restore();
    }
    if (w.after) g.fillText(w.after, w.x + w.width, w.y);
  }
  g.restore();
}

/** A hum and a tap, `size` pixels high. */
function mark(g: Pen, x: number, y: number, size: number, tap = 1) {
  g.lineCap = "round";
  g.lineWidth = size * 0.75;
  g.beginPath();
  g.moveTo(x + size * 0.375, y);
  g.lineTo(x + size * 1.54, y);
  g.stroke();
  g.beginPath();
  g.arc(x + size * 2.62, y, size * 0.5 * tap, 0, Math.PI * 2);
  g.fill();
}

function wordmark(g: Pen, color: string) {
  g.fillStyle = g.strokeStyle = color;
  mark(g, WORDS.x, 224, 29);
  write(g, "cadence", WORDS.x + 104, 240, 48);
}

/** The last hit rings out over an invitation. */
function ending(g: Pen, since: number) {
  g.fillStyle = "#fff";
  const size = 168;
  ["Make a", "beat out of", "anything."].forEach((text, i) => write(g, text, WORDS.x, WORDS.y + size * 0.8 + i * size * 1.02, size));
  g.fillStyle = g.strokeStyle = "#000";
  write(g, "cadence.bhanusadhu.com", WORDS.x, WORDS.y + size * 3.86, 70);
  mark(g, WORDS.x, FLOOR - 230, 300, 1 + 0.22 * Math.exp(-since / 0.12));
}

function write(g: Pen, text: string, x: number, y: number, size: number) {
  g.save();
  g.font = `600 ${size}px ${FONT}`;
  tighten(g, size * 0.75);
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.fillText(text, x, y);
  g.restore();
}
