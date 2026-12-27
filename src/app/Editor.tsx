import { Fragment, useEffect, useMemo, useState } from "react";
import {
  isExtra,
  isFull,
  mixOf,
  removeSound,
  setChord,
  setJustMine,
  setKey,
  setMix,
  setName,
  setStyle,
  songOf,
  soundsFor,
  type Beat,
  type SoundId,
  type Source,
} from "../engine/beat";
import { STYLES, STYLE_ORDER } from "../engine/styles";
import { degreeOf } from "../engine/arrange";
import { chordName, chordOnDegree, keyName, noteName } from "../engine/theory";
import type { Key, Mode, RowId } from "../engine/types";
import { Choices, Icon, Music, Panel, Switch, useFit, type Spot } from "./bits";
import { IDEAS, labelOf, madeOf, ROW, soundOf, withArticle } from "./names";
import { Pad } from "./Pad";
import { session, type State } from "./session";

type Open =
  | { what: "row"; row: RowId; at: Spot }
  | { what: "word"; sound: SoundId; at: Spot }
  | { what: "chord"; index: number; at: Spot }
  | { what: "tempo" | "key"; at: Spot };

/**
 * White names have to be big to be read, and need rows at least this many pixels apart. A phone on
 * its side with a lot of sounds has less, so there the names are small and all of them black.
 */
const BIG_NAMES = 18;

export function Editor({ s }: { s: State }) {
  const beat = s.beat!;
  const song = songOf(beat);
  const [size, setSize] = useState(0);
  const [open, setOpen] = useState<Open | null>(null);
  const L = useMemo(() => session.layout(), [beat, size, s.closeup]);

  useEffect(() => {
    const again = () => setSize((n) => n + 1);
    window.addEventListener("resize", again);
    void document.fonts.ready.then(again);
    return () => window.removeEventListener("resize", again);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el instanceof HTMLInputElement && el.type !== "range") return;
      if (e.metaKey || e.ctrlKey) {
        if (e.key.toLowerCase() !== "z") return;
        e.preventDefault();
        return e.shiftKey ? session.redo() : session.undo();
      }
      if (e.altKey || document.querySelector("dialog[open]")) return;
      if (e.key === " ") {
        // On a control reached with Tab, Space presses that control.
        if (el.matches("button:focus-visible")) return;
        e.preventDefault();
        return session.toggle();
      }
      const n = Number(e.key);
      if (n >= 1 && n <= 4) return session.change((b) => setStyle(b, STYLE_ORDER[n - 1]));
      if (e.key === "m") return session.change((b) => setJustMine(b, !b.justMine));
      if (e.key === "r") return void session.record();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  // The best part of adding a sound is saying what it was.
  useEffect(() => {
    const word = s.naming && document.querySelector(`[data-sound="${s.naming}"]`);
    if (!word) return;
    setOpen({ what: "word", sound: s.naming!, at: under(word) });
    session.asked();
  }, [s.naming]);

  const under = (el: Element, gap = 10): Spot => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.bottom + gap };
  };
  const above = (el: Element, gap = 12): Spot => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top - gap, corner: "bottom left" };
  };
  const close = () => setOpen(null);
  const hasOwn = s.has.size > 0;
  const full = isFull(beat);
  const apart = Math.min(...L.rows.slice(1).map((r, i) => r.mid - L.rows[i].mid));

  return (
    <main className="beat">
      <Title beat={beat} onWord={(sound, el) => setOpen({ what: "word", sound, at: under(el) })} />

      <div className={apart < BIG_NAMES ? "labels small" : "labels"} style={{ fontSize: Math.min(15, apart) }}>
        {L.rows.map((r) => {
          const { text, mine } = labelOf(beat, r.id, s.has);
          return (
            <button
              key={r.id}
              type="button"
              className={mine ? "yours" : undefined}
              style={{ top: r.mid }}
              aria-label={`${text}: sound and volume`}
              onClick={(e) => {
                const b = e.currentTarget.getBoundingClientRect();
                const low = b.top > innerHeight * 0.55;
                setOpen({ what: "row", row: r.id, at: low ? { x: b.left, y: b.top - 8, corner: "bottom left" } : { x: b.left, y: b.bottom + 8 } });
              }}
            >
              {text}
              {!mixOf(beat, r.id).on && <span className="off"> off</span>}
            </button>
          );
        })}
      </div>

      <Pad beat={beat} L={L} has={s.has} onChord={(index, x, y) => setOpen({ what: "chord", index, at: { x: x - 16, y: y - 8, corner: y > innerHeight * 0.5 ? "bottom left" : undefined } })} />

      <div className="dock">
        <button type="button" className="play" aria-label={s.playing ? "Pause" : "Play"} onClick={() => session.toggle()}>
          <Icon name={s.playing ? "pause" : "play"} size={34} />
        </button>
        <Choices
          label="Style"
          value={beat.style}
          options={STYLE_ORDER.map((id) => ({ id, name: STYLES[id].name }))}
          onPick={(id) => session.change((b) => setStyle(b, id))}
        />
        <div className="pair">
          <button type="button" className="plain" onClick={(e) => setOpen({ what: "tempo", at: above(e.currentTarget) })}>
            {song.bpm} bpm
          </button>
          <button type="button" className="plain" onClick={(e) => setOpen({ what: "key", at: above(e.currentTarget) })}>
            <Music>{keyName(song.key)}</Music>
          </button>
        </div>
        {hasOwn && (
          <Switch on={beat.justMine} onFlip={(on) => session.change((b) => setJustMine(b, on))}>
            Only {s.guest ? "their" : "my"} sounds
          </Switch>
        )}
        <div className="pair last">
          <button type="button" className="plain" disabled={full} title={full ? "Take a sound out first" : undefined} onClick={() => void session.record({ what: "sound" })}>
            {full ? "No more room" : "Add a sound"}
          </button>
          {s.guest ? (
            <button type="button" className="give" onClick={() => session.home()}>
              Make your own
            </button>
          ) : (
            <button type="button" className="plain" onClick={() => void session.record()}>
              New beat
            </button>
          )}
        </div>
      </div>

      {open?.what === "word" && <WordPanel beat={beat} sound={open.sound} at={open.at} onClose={close} />}
      {open?.what === "row" && <RowPanel beat={beat} row={open.row} has={s.has} guest={s.guest} at={open.at} onClose={close} />}
      {open?.what === "chord" && <ChordPanel beat={beat} index={open.index} at={open.at} onClose={close} />}
      {open?.what === "tempo" && <TempoPanel beat={beat} at={open.at} onClose={close} />}
      {open?.what === "key" && <KeyPanel beat={beat} at={open.at} onClose={close} />}
      {s.problem && (
        <div className="toast" role="alert">
          <p>
            {s.problem.title} {s.problem.help}
          </p>
          <button type="button" aria-label="Close" onClick={() => session.dismiss()}>
            <Icon name="close" size={20} />
          </button>
        </div>
      )}
    </main>
  );
}

function Title({ beat, onWord }: { beat: Beat; onWord(sound: SoundId, el: Element): void }) {
  const words = madeOf(beat.names);
  const ref = useFit(`${beat.justMine}${words.map((w) => w.name).join()}`);

  return (
    <h1 ref={ref} className="made">
      Made out of{beat.justMine && " nothing but"}
      {words.map(({ sound, name }, i) => {
        const full = withArticle(name);
        const last = i === words.length - 1;
        return (
          <Fragment key={sound}>
            {" "}
            <span className="thing">
              {last && i > 0 && "and "}
              {full.slice(0, full.length - name.length)}
              <button type="button" title="Rename" data-sound={sound} onClick={(e) => onWord(sound, e.currentTarget)}>
                {name}
              </button>
              {last ? "." : i < words.length - 2 && ","}
            </span>
          </Fragment>
        );
      })}
    </h1>
  );
}

function WordPanel({ beat, sound, at, onClose }: { beat: Beat; sound: SoundId; at: Spot; onClose(): void }) {
  const [text, setText] = useState(beat.names[sound] ?? "");
  const done = (name: string) => {
    const clean = name.trim().slice(0, 24);
    // Every sound with the same word is the same thing to them, so rename them together.
    if (clean) {
      session.change((b) => (Object.keys(b.names) as SoundId[]).filter((k) => b.names[k] === beat.names[sound]).reduce((all, k) => setName(all, k, clean), b));
    }
    onClose();
  };
  return (
    <Panel at={at} label="What was it?" onClose={onClose} typing>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          done(text);
        }}
      >
        <label className="field">
          What was it?
          <input data-first value={text} maxLength={24} autoComplete="off" spellCheck={false} onFocus={(e) => e.target.select()} onChange={(e) => setText(e.target.value)} />
        </label>
      </form>
      <div className="ideas">
        {IDEAS[sound === "voice" ? "voice" : "tap"].map((w) => (
          <button key={w} type="button" onClick={() => done(w)}>
            {w}
          </button>
        ))}
      </div>
    </Panel>
  );
}

function RowPanel({ beat, row, has, guest, at, onClose }: { beat: Beat; row: RowId; has: ReadonlySet<SoundId>; guest: boolean; at: Spot; onClose(): void }) {
  const mix = mixOf(beat, row);
  const own = soundsFor(row).find((x) => has.has(x));
  const word = own ? (beat.names[own] ?? "sound") : "sound";
  const id = soundOf(row);
  const change = (c: Parameters<typeof setMix>[2], merge: string | null = null) => session.change((b) => setMix(b, row, c), merge);
  return (
    <Panel at={at} label={`${labelOf(beat, row, has).text}: sound and volume`} onClose={onClose}>
      <div className="stack">
        {own && !isExtra(row) && (
          <Choices<Source>
            label="Sound"
            value={beat.justMine ? "mine" : mix.source}
            options={[
              { id: "mine", name: `${guest ? "The" : "Your"} ${word}` },
              { id: "kit", name: ROW[row] },
              { id: "both", name: "Both" },
            ]}
            onPick={(source) => {
              session.change((b) => setMix(source === "mine" ? b : setJustMine(b, false), row, { source }));
            }}
          />
        )}
        <label className="field">
          Volume
          <input
            type="range"
            min={-18}
            max={8}
            step={1}
            value={mix.level}
            aria-valuetext={`${mix.level > 0 ? "plus " : ""}${mix.level} decibels`}
            onChange={(e) => change({ level: Number(e.target.value) }, `level ${row}`)}
            onPointerUp={() => session.settle()}
          />
        </label>
        <Switch on={mix.on} onFlip={(on) => change({ on })}>
          {mix.on ? "On" : "Off"}
        </Switch>
        {row === "melody" && (
          <button type="button" className="line" onClick={() => void session.record({ what: "hum" })}>
            Hum a new tune
          </button>
        )}
        {id && id !== "voice" && (
          <button type="button" className="line" onClick={() => void session.record({ what: "sound", row: id })}>
            Record a new sound for this
          </button>
        )}
        {isExtra(row) && (
          <button
            type="button"
            className="line"
            onClick={() => {
              onClose();
              session.change((b) => removeSound(b, row));
            }}
          >
            Remove this sound
          </button>
        )}
      </div>
    </Panel>
  );
}

function ChordPanel({ beat, index, at, onClose }: { beat: Beat; index: number; at: Spot; onClose(): void }) {
  const song = songOf(beat);
  const now = song.harmony[index];
  if (!now) return null;
  const current = degreeOf(now, song.key);
  const size = STYLES[beat.style].chordSize;
  return (
    <Panel at={at} label="Pick a chord" onClose={onClose} wide>
      <div className="chords" role="radiogroup" aria-label="Chord">
        {[0, 1, 2, 3, 4, 5, 6].map((degree) => (
          <button
            key={degree}
            type="button"
            role="radio"
            aria-checked={degree === current}
            data-first={degree === current || undefined}
            onClick={() => {
              if (degree !== current) session.change((b) => setChord(b, index, degree));
              session.preview((p) => p.row === "chords" && p.step === now.step);
            }}
          >
            <Music>{chordName(chordOnDegree(song.key, degree, size), song.key)}</Music>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function TempoPanel({ beat, at, onClose }: { beat: Beat; at: Spot; onClose(): void }) {
  const { bpm } = songOf(beat);
  const go = (to: number, merge: string | null = null) => session.tempo(to, merge);
  return (
    <Panel at={at} label="Tempo" onClose={onClose}>
      <div className="tempo">
        <button type="button" aria-label="Slower" onClick={() => go(bpm - 1)}>
          <Icon name="minus" />
        </button>
        <output>{bpm}</output>
        <button type="button" aria-label="Faster" onClick={() => go(bpm + 1)}>
          <Icon name="plus" />
        </button>
      </div>
      <label className="field">
        <span className="unseen">Beats per minute</span>
        <input data-first type="range" min={50} max={180} value={bpm} onChange={(e) => go(Number(e.target.value), "tempo")} onPointerUp={() => session.settle()} />
      </label>
    </Panel>
  );
}

function KeyPanel({ beat, at, onClose }: { beat: Beat; at: Spot; onClose(): void }) {
  const { key } = songOf(beat);
  const pick = (to: Key) => session.change((b) => setKey(b, to));
  return (
    <Panel at={at} label="Key" onClose={onClose}>
      <div className="notes" role="radiogroup" aria-label="Note">
        {Array.from({ length: 12 }, (_, tonic) => (
          <button key={tonic} type="button" role="radio" aria-checked={tonic === key.tonic} data-first={tonic === key.tonic || undefined} onClick={() => pick({ ...key, tonic })}>
            <Music>{noteName(tonic, { tonic, mode: key.mode })}</Music>
          </button>
        ))}
      </div>
      <Choices<Mode>
        label="Mode"
        value={key.mode}
        options={[
          { id: "major", name: "Major" },
          { id: "minor", name: "Minor" },
        ]}
        onPick={(mode) => pick({ ...key, mode })}
      />
    </Panel>
  );
}
