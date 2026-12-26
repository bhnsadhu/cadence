import type { Song } from "../engine/types";
import { splitName, lineWidth, type Pen } from "./draw";
import { endX, pitchY, rowOf, stepX, type Layout } from "./layout";
import { noteName } from "../engine/theory";
import type { RowId } from "../engine/types";

/** What the pointer or the keyboard is on. */
export type Spotlight =
  | { on: "step"; row: RowId; step: number; filled: boolean; keyboard?: boolean }
  | { on: "note"; voice: "melody" | "bass"; index: number; keyboard?: boolean }
  | { on: "gap"; voice: "melody" | "bass"; step: number; midi: number; keyboard?: boolean }
  | { on: "chord"; step: number; length: number; keyboard?: boolean };

const WHITE = "#ffffff";

export function drawSpotlight(g: Pen, L: Layout, song: Song, s: Spotlight) {
  g.save();
  g.strokeStyle = g.fillStyle = WHITE;
  g.lineCap = "round";
  if (s.on === "step") {
    const row = rowOf(L, s.row);
    if (!row) return g.restore();
    const x = stepX(L, s.step);
    if (!s.filled) {
      g.globalAlpha = 0.5;
      circle(g, x, row.mid, L.dot * 0.62);
      g.fill();
    }
    if (s.filled || s.keyboard) {
      g.globalAlpha = 1;
      g.lineWidth = 2.5;
      circle(g, x, row.mid, L.dot * 1.05 + 5);
      g.stroke();
    }
  } else if (s.on === "chord") {
    const row = rowOf(L, "chords");
    if (row) {
      g.lineWidth = 2.5;
      const x0 = stepX(L, s.step) - L.dot - 6;
      const x1 = endX(L, s.step + s.length) + L.dot * 0.5;
      g.beginPath();
      g.roundRect(x0, row.top + 2, x1 - x0, row.height - 2, 14);
      g.stroke();
    }
  } else {
    const row = rowOf(L, s.voice);
    if (!row) return g.restore();
    const scale = L[s.voice];
    const wide = s.voice === "melody" ? lineWidth(L) : Math.max(6, L.dot * 0.95);
    const note = s.on === "note" ? song[s.voice][s.index] : { step: s.step, length: 2, midi: s.midi };
    if (!note) return g.restore();
    const y = pitchY(row, scale, note.midi);
    const x0 = stepX(L, note.step);
    const x1 = Math.max(x0 + 0.1, endX(L, note.step + note.length));
    if (s.on === "gap") {
      g.globalAlpha = s.keyboard ? 0.8 : 0.45;
      g.lineWidth = wide;
      line(g, x0, x1, y);
    } else {
      // A halo under the note, so the note itself stays as it is.
      g.globalCompositeOperation = "destination-over";
      g.globalAlpha = 0.4;
      g.lineWidth = wide + 14;
      line(g, x0, x1, y);
      g.globalCompositeOperation = "source-over";
    }
    g.globalAlpha = 1;
    const { letter, accidental } = splitName(noteName(note.midi, song.key));
    g.textAlign = "left";
    g.textBaseline = "alphabetic";
    g.font = "600 17px Cadence, system-ui, sans-serif";
    const up = y - wide / 2 - 14;
    g.fillText(letter, x0 - 4, up);
    if (accidental) {
      const w = g.measureText(letter).width;
      g.font = "600 12px Cadence, system-ui, sans-serif";
      g.fillText(accidental, x0 - 4 + w, up - 5);
    }
  }
  g.restore();
}

function circle(g: Pen, x: number, y: number, r: number) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
}

function line(g: Pen, x0: number, x1: number, y: number) {
  g.beginPath();
  g.moveTo(x0, y);
  g.lineTo(x1, y);
  g.stroke();
}
