import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { addHit, choiceAt, hitAt, lengthOf, putNote, removeHits, removeNote, songOf, type Beat, type SoundId } from "../engine/beat";
import { noteName, scalePitchClasses, snapToKey } from "../engine/theory";
import type { DrumKind, Key, RowId, Song } from "../engine/types";
import { lineWidth } from "../score/draw";
import { endX, midiAtY, pitchY, rowAtY, stepAtX, stepX, type Layout } from "../score/layout";
import { drawSpotlight, type Spotlight } from "../score/overlay";
import { labelOf } from "./names";
import { session } from "./session";

type Voice = "melody" | "bass";
const isVoice = (row: RowId): row is Voice => row === "melody" || row === "bass";

type Under =
  | { on: "step"; row: RowId; step: number; filled: boolean }
  | { on: "note"; voice: Voice; index: number; end: boolean }
  | { on: "gap"; voice: Voice; step: number; midi: number }
  | { on: "chord"; index: number };

/** What is under a point of the score. */
function under(L: Layout, song: Song, x: number, y: number): Under | null {
  const row = rowAtY(L, y);
  if (!row) return null;
  const step = stepAtX(L, x);
  if (isVoice(row.id)) {
    const voice = row.id;
    const reach = Math.max(13, lineWidth(L));
    let best: { index: number; away: number; end: boolean } | null = null;
    song[voice].forEach((n, index) => {
      const from = stepX(L, n.step) - reach;
      const to = Math.max(from + reach * 2, endX(L, n.step + n.length) + reach * 0.8);
      const away = Math.abs(y - pitchY(row, L[voice], n.midi));
      if (x < from || x > to || away > reach * 1.5 || (best && best.away <= away)) return;
      best = { index, away, end: x > to - Math.max(15, (to - from) * 0.22) && to - from > 34 };
    });
    if (best) return { on: "note", voice, ...(best as { index: number; end: boolean }) };
    return step === null ? null : { on: "gap", voice, step, midi: snapToKey(midiAtY(row, L[voice], y), song.key) };
  }
  if (step === null) return null;
  if (row.id === "chords") {
    const index = choiceAt(song, step);
    return index < 0 ? null : { on: "chord", index };
  }
  return { on: "step", row: row.id, step, filled: hitAt(song, row.id, step) !== undefined };
}

type Gesture =
  | { do: "paint"; row: RowId; add: boolean; last: number; merge: string }
  | { do: "move" | "stretch"; voice: Voice; index: number; base: Beat; x: number; y: number; midi: number; moved: boolean; fresh: boolean; merge: string }
  | { do: "wait"; at: Under; x: number; y: number };

let gestures = 0;

/** The part of the score you can touch: tap steps in and out, drag notes around, pick chords. */
export function Pad({ beat, L, has, onChord }: { beat: Beat; L: Layout; has: ReadonlySet<SoundId>; onChord(index: number, x: number, y: number): void }) {
  const song = songOf(beat);
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [cursor, setCursor] = useState("default");
  const [chosen, setChosen] = useState<{ voice: Voice; index: number } | null>(null);
  const spot = useRef<Spotlight | null>(null);
  const keyed = useRef<Spotlight | null>(null);

  // The overlay is drawn with the score, from whatever is newest.
  const latest = useRef({ song, chosen });
  latest.current = { song, chosen };
  useEffect(() => {
    session.overlay = (g, layout) => {
      const { song, chosen } = latest.current;
      if (chosen && song[chosen.voice][chosen.index]) drawSpotlight(g, layout, song, { on: "note", ...chosen });
      const s = keyed.current ?? spot.current;
      if (s && !(s.on === "note" && chosen && s.index === chosen.index && s.voice === chosen.voice)) drawSpotlight(g, layout, song, s);
    };
    return () => {
      session.overlay = null;
    };
  }, []);

  // Going closer decides where the score is scrolled to, and the element follows.
  useLayoutEffect(() => {
    if (!L.far) ref.current!.scrollLeft = session.scroll;
  }, [L.far, L.width]);

  // A finger on a note moves the note, not the score.
  const onNote = useRef((_x: number, _y: number) => false as boolean);
  onNote.current = (x, y) => !L.far && under(L, song, x + session.scroll, y)?.on === "note";
  useEffect(() => {
    const el = ref.current!;
    const start = (e: TouchEvent) => {
      if (e.touches.length === 1 && onNote.current(e.touches[0].clientX, e.touches[0].clientY)) e.preventDefault();
    };
    el.addEventListener("touchstart", start, { passive: false });
    return () => el.removeEventListener("touchstart", start);
  }, []);

  useEffect(() => setChosen(null), [L.far]);

  const light = (s: Spotlight | null) => {
    if (JSON.stringify(s) === JSON.stringify(spot.current)) return;
    spot.current = s;
    session.redraw();
  };

  const toggle = (row: RowId, step: number, add: boolean, merge: string | null) => {
    if (add) {
      session.change((b) => addHit(b, row as DrumKind, step), merge);
      session.preview((p) => p.row === row && Math.abs(p.step - step) < 0.01);
    } else session.change((b) => removeHits(b, row, step), merge);
  };

  const press = (u: Under, x: number, y: number, touch: boolean) => {
    const merge = `g${++gestures}`;
    if (u.on === "chord") {
      setChosen(null);
      return onChord(u.index, stepX(L, song.harmony[u.index].step) - session.scroll, L.rows.find((r) => r.id === "chords")!.top);
    }
    if (u.on === "step") {
      setChosen(null);
      toggle(u.row, u.step, !u.filled, merge);
      if (!touch) gesture.current = { do: "paint", row: u.row, add: !u.filled, last: u.step, merge };
      return;
    }
    if (u.on === "note") {
      const midi = song[u.voice][u.index].midi;
      setChosen({ voice: u.voice, index: u.index });
      session.previewNote(u.voice, midi);
      gesture.current = { do: u.end ? "stretch" : "move", voice: u.voice, index: u.index, base: beat, x, y, midi, moved: false, fresh: false, merge };
      return;
    }
    // A new note. Keep dragging to make it longer.
    const { beat: next, index } = putNote(beat, u.voice, { step: u.step, length: 2, midi: u.midi });
    session.change(next, merge);
    setChosen({ voice: u.voice, index });
    session.previewNote(u.voice, u.midi);
    gesture.current = { do: "stretch", voice: u.voice, index, base: next, x, y, midi: u.midi, moved: false, fresh: true, merge };
  };

  const down = (e: PointerEvent) => {
    if (e.button !== 0) return;
    if (L.far) return session.goCloser(e.clientX);
    const x = e.clientX + session.scroll;
    const u = under(L, song, x, e.clientY);
    if (!u) return setChosen(null);
    if (e.pointerType === "touch" && u.on !== "note") {
      // Could be the start of a scroll. Decide when the finger lifts.
      gesture.current = { do: "wait", at: u, x: e.clientX, y: e.clientY };
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    press(u, x, e.clientY, e.pointerType === "touch");
  };

  const move = (e: PointerEvent) => {
    const x = e.clientX + session.scroll;
    const y = e.clientY;
    const g = gesture.current;
    if (g?.do === "wait") {
      if (Math.hypot(e.clientX - g.x, y - g.y) > 10) gesture.current = null;
      return;
    }
    if (g?.do === "paint") {
      const step = stepAtX(L, x);
      if (step === null || step === g.last) return;
      const [from, to] = step > g.last ? [g.last + 1, step] : [step, g.last - 1];
      for (let s = from; s <= to; s++) if ((hitAt(songOf(session.state.beat!), g.row, s) !== undefined) !== g.add) toggle(g.row, s, g.add, g.merge);
      g.last = step;
      light(null);
      return;
    }
    if (g) {
      const note = songOf(g.base)[g.voice][g.index];
      const steps = Math.round((x - g.x) / L.step);
      if (!g.moved && Math.hypot(x - g.x, y - g.y) < 5) return;
      g.moved = true;
      const to =
        g.do === "stretch"
          ? { ...note, length: Math.max(1, note.length + steps) }
          : { ...note, step: Math.max(0, note.step + steps), midi: note.midi - (y - g.y) / L[g.voice].semitone };
      const { beat: next, index } = putNote(g.base, g.voice, to, g.index);
      session.change(next, g.merge);
      setChosen({ voice: g.voice, index });
      const midi = songOf(next)[g.voice][index].midi;
      if (midi !== g.midi) {
        g.midi = midi;
        session.previewNote(g.voice, midi);
      }
      return;
    }
    if (e.pointerType === "touch") return;
    if (L.far) return setCursor("zoom-in");
    const u = under(L, song, x, y);
    keyed.current = null;
    setCursor(u?.on === "note" ? (u.end ? "ew-resize" : "grab") : u ? "pointer" : "default");
    if (!u) return light(null);
    if (u.on === "chord") {
      const c = song.harmony[u.index];
      return light({ on: "chord", step: c.step, length: c.length });
    }
    light(u);
  };

  const up = (e: PointerEvent) => {
    const g = gesture.current;
    gesture.current = null;
    if (g?.do === "wait") press(g.at, g.x + session.scroll, g.y, true);
    gesture.current = null;
    session.settle();
    if (e.pointerType === "touch") light(null);
  };

  const remove = () => {
    if (!chosen) return false;
    session.change((b) => removeNote(b, chosen.voice, chosen.index));
    setChosen(null);
    return true;
  };

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      if ((e.key === "Delete" || e.key === "Backspace") && !(e.target instanceof HTMLInputElement) && remove()) e.preventDefault();
      if (e.key === "Escape") setChosen(null);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  return (
    <>
      <div
        ref={ref}
        className="pad"
        style={{ cursor }}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          gesture.current = null;
          session.settle();
        }}
        onPointerLeave={() => !gesture.current && light(null)}
        onDoubleClick={() => remove()}
        onContextMenu={(e) => {
          const u = under(L, song, e.clientX + session.scroll, e.clientY);
          if (u?.on === "note") {
            e.preventDefault();
            session.change((b) => removeNote(b, u.voice, u.index));
            setChosen(null);
          }
        }}
        onScroll={(e) => {
          if (L.far) return;
          session.scroll = e.currentTarget.scrollLeft;
          session.redraw();
        }}
      >
        <div style={{ width: L.far ? 1 : L.width, height: 1 }} />
      </div>
      {chosen && (
        <button type="button" className="plain unnote" onClick={remove}>
          Remove note
        </button>
      )}
      {L.rows.map((r) => (
        <RowKeys key={r.id} row={r.id} name={labelOf(beat, r.id, has).text} beat={beat} L={L} onLight={(s) => ((keyed.current = s), session.redraw())} onToggle={toggle} onChord={onChord} />
      ))}
    </>
  );
}

const beatName = (step: number) => {
  const part = step % 4;
  return `Bar ${Math.floor(step / 16) + 1}, beat ${Math.floor((step % 16) / 4) + 1}${part ? `, ${["", "e", "and", "a"][part]}` : ""}`;
};

const spoken = (midi: number, key: Key) => noteName(midi, key).replace("b", " flat").replace("#", " sharp");

/** The same editing from the keyboard: arrows move along a row, Enter puts something there. */
function RowKeys({ row, name, beat, L, onLight, onToggle, onChord }: {
  row: RowId;
  name: string;
  beat: Beat;
  L: Layout;
  onLight(s: Spotlight | null): void;
  onToggle(row: RowId, step: number, add: boolean, merge: string | null): void;
  onChord(index: number, x: number, y: number): void;
}) {
  const song = songOf(beat);
  const total = lengthOf(song);
  const [at, setAt] = useState(0);
  const step = Math.min(at, total - 1);
  const [focused, setFocused] = useState(false);
  const place = L.rows.find((r) => r.id === row)!;
  const voice = isVoice(row) ? row : null;
  const index = voice ? song[voice].findIndex((n) => step >= n.step && step < n.step + n.length) : -1;
  const note = voice && index >= 0 ? song[voice][index] : undefined;
  const slot = row === "chords" ? choiceAt(song, step) : -1;
  const hit = !voice && row !== "chords" ? hitAt(song, row, step) : undefined;

  let what: string;
  if (voice) what = note ? `${spoken(note.midi, song.key)}, ${note.length} ${note.length === 1 ? "step" : "steps"}${note.yours ? ", yours" : ""}` : "empty";
  else if (row === "chords") what = song.chords.find((c) => c.step >= song.harmony[slot].step)?.name.replace(/^([A-G])b/, "$1 flat ").replace(/^([A-G])#/, "$1 sharp ") ?? "";
  else what = hit ? (hit.yours ? "your hit" : "hit") : "empty";

  useEffect(() => {
    if (!focused) return;
    if (voice) onLight(note ? { on: "note", voice, index, keyboard: true } : { on: "gap", voice, step, midi: near(song, voice, step), keyboard: true });
    else if (row === "chords") onLight({ on: "chord", step: song.harmony[slot].step, length: song.harmony[slot].length, keyboard: true });
    else onLight({ on: "step", row, step, filled: hit !== undefined, keyboard: true });
  }, [focused, step, beat]);

  const key = (e: KeyboardEvent) => {
    const go = (to: number) => {
      e.preventDefault();
      setAt(Math.min(total - 1, Math.max(0, to)));
    };
    const side = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    const rise = e.key === "ArrowUp" ? 1 : e.key === "ArrowDown" ? -1 : 0;
    if (e.key === "Home") return go(0);
    if (e.key === "End") return go(total - 1);
    if (row === "chords") {
      const c = song.harmony[slot];
      if (side) return go(side > 0 ? c.step + c.length : Math.max(0, c.step - 1));
      if (e.key === "Enter") {
        e.preventDefault();
        onChord(slot, stepX(L, c.step) - session.scroll, place.top);
      }
      return;
    }
    if (voice && note) {
      if (side && e.shiftKey) {
        e.preventDefault();
        return session.change((b) => putNote(b, voice, { ...note, length: Math.max(1, note.length + side) }, index).beat);
      }
      if (rise) {
        e.preventDefault();
        const midi = stepInScale(note.midi, rise, song.key);
        session.change((b) => putNote(b, voice, { ...note, midi }, index).beat);
        return session.previewNote(voice, midi);
      }
      if (e.key === "Enter") return e.preventDefault();
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        e.stopPropagation();
        return session.change((b) => removeNote(b, voice, index));
      }
    }
    if (side) return go(step + side * (e.shiftKey ? 4 : 1));
    if (e.key === "Enter" && voice) {
      e.preventDefault();
      const midi = near(song, voice, step);
      session.change((b) => putNote(b, voice, { step, length: 2, midi }).beat);
      session.previewNote(voice, midi);
    } else if (!voice && (e.key === "Enter" || ((e.key === "Delete" || e.key === "Backspace") && hit))) {
      e.preventDefault();
      onToggle(row, step, hit === undefined, null);
    }
  };

  return (
    <div
      className="keys"
      role="slider"
      tabIndex={0}
      aria-label={`${name}: arrows move, Enter ${row === "chords" ? "picks a chord" : "adds or removes"}`}
      aria-valuemin={1}
      aria-valuemax={total}
      aria-valuenow={step + 1}
      aria-valuetext={`${beatName(step)}: ${what}`}
      style={{ left: L.left - session.scroll, top: place.top, width: L.width - L.left, height: place.height }}
      onKeyDown={key}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        onLight(null);
      }}
    />
  );
}

/** A sensible pitch for a new note: the last one before it. */
function near(song: Song, voice: Voice, step: number): number {
  const before = song[voice].filter((n) => n.step <= step).at(-1) ?? song[voice][0];
  return before?.midi ?? snapToKey(voice === "bass" ? 38 : 66, song.key);
}

function stepInScale(midi: number, by: 1 | -1, key: Key): number {
  const pcs = scalePitchClasses(key);
  let m = midi + by;
  while (!pcs.includes(((m % 12) + 12) % 12)) m += by;
  return m;
}
