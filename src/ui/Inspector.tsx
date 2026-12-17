import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ago, type Beat } from "../app/beat";
import { colorOf, seconds, soundPeaks, USE_LABEL, type PantrySound, type SoundUse } from "../app/pantry";
import { STYLES } from "../engine/styles";
import { keyName, NOTE_NAMES } from "../engine/theory";
import type { Song } from "../engine/types";
import { Wave } from "./Wave";

const GUESS_WORD: Record<PantrySound["profile"]["guess"], string> = {
  kick: "kick",
  snare: "snare",
  hat: "hat",
  openhat: "open hat",
  tonal: "tone",
};

export function Inspector({
  sound,
  beat,
  song,
  onChange,
  onTrim,
  onAudition,
  onUse,
  onRerecord,
  onDelete,
  onClose,
}: {
  sound: PantrySound | null;
  beat: Beat | null;
  song: Song | null;
  onChange(s: PantrySound): void;
  onTrim(s: PantrySound, start: number, end: number): void;
  onAudition(s: PantrySound, midi?: number): void;
  onUse(s: PantrySound): void;
  onRerecord(s: PantrySound): void;
  onDelete(s: PantrySound): void;
  onClose(): void;
}) {
  if (!sound) return <Heard beat={beat} song={song} />;
  return (
    <aside className="insp" aria-label="Sound" style={{ "--c": colorOf(sound) } as CSSProperties}>
      <SoundEditor
        key={sound.id}
        sound={sound}
        beat={beat}
        song={song}
        onChange={onChange}
        onTrim={onTrim}
        onAudition={onAudition}
        onUse={onUse}
        onRerecord={onRerecord}
        onDelete={onDelete}
        onClose={onClose}
      />
    </aside>
  );
}

function SoundEditor({
  sound,
  beat,
  song,
  onChange,
  onTrim,
  onAudition,
  onUse,
  onRerecord,
  onDelete,
  onClose,
}: {
  sound: PantrySound;
  beat: Beat | null;
  song: Song | null;
  onChange(s: PantrySound): void;
  onTrim(s: PantrySound, start: number, end: number): void;
  onAudition(s: PantrySound, midi?: number): void;
  onUse(s: PantrySound): void;
  onRerecord(s: PantrySound): void;
  onDelete(s: PantrySound): void;
  onClose(): void;
}) {
  const [name, setName] = useState(sound.name);
  useEffect(() => setName(sound.name), [sound.name]);
  const instrument = sound.useAs === "melody";
  const inUse =
    beat && (instrument ? beat.melodySound === sound.id : beat.drumSounds[sound.useAs as Exclude<SoundUse, "melody">] === sound.id);

  return (
    <>
      <div className="ih">
        <div className="big" aria-hidden="true">
          <i />
        </div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <input
            aria-label="Sound name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => {
              const n = name.trim().slice(0, 40);
              if (n && n !== sound.name) onChange({ ...sound, name: n });
              else setName(sound.name);
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          />
          <span className="num">
            Recorded {ago(sound.createdAt) === "now" ? "just now" : `${ago(sound.createdAt)} ago`} · {seconds(sound).toFixed(2)} s
          </span>
        </div>
        <button className="x" onClick={onClose} aria-label="Close sound" title="Close (Esc)">
          ×
        </button>
      </div>

      <TrimBox sound={sound} onTrim={onTrim} onAudition={onAudition} />

      <div className="guess">
        <span>Sounds like a</span>
        <b>{GUESS_WORD[sound.profile.guess]}</b>
        <span>· {sound.profile.reason}</span>
      </div>

      <div className="field">
        <label htmlFor="use-as">Use as</label>
        <select id="use-as" value={sound.useAs} onChange={(e) => onChange({ ...sound, useAs: e.target.value as SoundUse })}>
          {(Object.keys(USE_LABEL) as SoundUse[]).map((u) => (
            <option key={u} value={u}>
              {USE_LABEL[u]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="pitch">Pitch</label>
        <input
          id="pitch"
          type="range"
          min={-12}
          max={12}
          step={1}
          value={sound.pitch}
          onChange={(e) => onChange({ ...sound, pitch: Number(e.target.value) })}
          onPointerUp={() => onAudition(sound, instrument ? (sound.profile.rootMidi ?? 60) : undefined)}
        />
        <span className="val">{sound.pitch > 0 ? `+${sound.pitch}` : sound.pitch === 0 ? "0" : `−${-sound.pitch}`} st</span>
      </div>
      <div className="field">
        <label htmlFor="room">Room</label>
        <input
          id="room"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(sound.room * 100)}
          onChange={(e) => onChange({ ...sound, room: Number(e.target.value) / 100 })}
          onPointerUp={() => onAudition(sound, instrument ? (sound.profile.rootMidi ?? 60) : undefined)}
        />
        <span className="val">{Math.round(sound.room * 100)}%</span>
      </div>

      <div className="hr" />

      <div className="field instr">
        <div>
          <b>Play it as an instrument</b>
          <p>One sound, every note. Pitched across the keys.</p>
        </div>
        <button
          className="toggle"
          role="switch"
          aria-checked={instrument}
          aria-label="Play it as an instrument"
          onClick={() =>
            onChange({ ...sound, useAs: instrument ? (sound.profile.guess === "tonal" ? "snare" : sound.profile.guess) : "melody" })
          }
        />
      </div>
      {instrument && <Keys sound={sound} song={song} onPlay={(m) => onAudition(sound, m)} />}

      <div className="actions">
        <button className="btn" onClick={() => onRerecord(sound)}>
          Re-record
        </button>
        <button className="btn" onClick={() => onDelete(sound)}>
          Delete
        </button>
        <button className="btn pri" onClick={() => onUse(sound)} disabled={!beat || !!inUse}>
          {!beat ? "No beat open" : inUse ? "In this beat" : `Use as ${USE_LABEL[sound.useAs].toLowerCase()}`}
        </button>
      </div>
    </>
  );
}

/** The whole recording with two handles that set where the sound starts and ends. */
function TrimBox({
  sound,
  onTrim,
  onAudition,
}: {
  sound: PantrySound;
  onTrim(s: PantrySound, start: number, end: number): void;
  onAudition(s: PantrySound): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const n = sound.samples.length;
  const [draft, setDraft] = useState<{ start: number; end: number } | null>(null);
  const t = draft ?? sound.trim;
  const pad = 10;
  const frac = (i: number) => i / Math.max(1, n);
  const toIndex = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    const f = (clientX - r.left - pad) / Math.max(1, r.width - pad * 2);
    return Math.round(Math.max(0, Math.min(1, f)) * n);
  };
  const minLen = Math.round(sound.sampleRate * 0.02);

  const drag = (edge: "start" | "end") => (e: ReactPointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    let latest = { ...sound.trim };
    const move = (ev: PointerEvent) => {
      const i = toIndex(ev.clientX);
      latest =
        edge === "start"
          ? { start: Math.min(i, latest.end - minLen), end: latest.end }
          : { start: latest.start, end: Math.max(i, latest.start + minLen) };
      setDraft(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setDraft(null);
      onTrim(sound, latest.start, latest.end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const nudge = (edge: "start" | "end") => (e: KeyboardEvent) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const d = Math.round(sound.sampleRate * (e.shiftKey ? 0.05 : 0.01)) * (e.key === "ArrowLeft" ? -1 : 1);
    if (edge === "start") onTrim(sound, Math.max(0, Math.min(t.start + d, t.end - minLen)), t.end);
    else onTrim(sound, t.start, Math.min(n, Math.max(t.end + d, t.start + minLen)));
  };

  const left = `calc(${pad}px + (100% - ${pad * 2}px) * ${frac(t.start)})`;
  const right = `calc(${pad}px + (100% - ${pad * 2}px) * ${1 - frac(t.end)})`;
  return (
    <div className="wavebox" ref={box}>
      <Wave peaks={soundPeaks(sound, 56, true)} width={280} height={60} color={colorOf(sound)} bar={3} stretch />
      <button className="play" onClick={() => onAudition(sound)} aria-label={`Play ${sound.name}`} title="Play" />
      <span className="dim" style={{ left: 1, width: left, borderRadius: "11px 0 0 11px" }} />
      <span className="dim" style={{ right: 1, width: right, borderRadius: "0 11px 11px 0" }} />
      <span
        className="trim"
        role="slider"
        tabIndex={0}
        aria-label="Sound start"
        aria-valuemin={0}
        aria-valuemax={Math.round((n / sound.sampleRate) * 1000)}
        aria-valuenow={Math.round((t.start / sound.sampleRate) * 1000)}
        aria-valuetext={`${(t.start / sound.sampleRate).toFixed(2)} seconds`}
        style={{ left }}
        onPointerDown={drag("start")}
        onKeyDown={nudge("start")}
      />
      <span
        className="trim"
        role="slider"
        tabIndex={0}
        aria-label="Sound end"
        aria-valuemin={0}
        aria-valuemax={Math.round((n / sound.sampleRate) * 1000)}
        aria-valuenow={Math.round((t.end / sound.sampleRate) * 1000)}
        aria-valuetext={`${(t.end / sound.sampleRate).toFixed(2)} seconds`}
        style={{ left: `calc(${pad}px + (100% - ${pad * 2}px) * ${frac(t.end)})` }}
        onPointerDown={drag("end")}
        onKeyDown={nudge("end")}
      />
    </div>
  );
}

const WHITE = [0, 2, 4, 5, 7, 9, 11];

/** Two octaves from C3. Keys the melody uses are lit; click any key to hear the sound there. */
function Keys({ sound, song, onPlay }: { sound: PantrySound; song: Song | null; onPlay(midi: number): void }) {
  const low = 48;
  const used = new Set(song?.melody.map((n) => n.midi) ?? []);
  const whites: number[] = [];
  for (let m = low; m < low + 24; m++) if (WHITE.includes(m % 12)) whites.push(m);
  const blacks: { midi: number; left: number }[] = [];
  whites.forEach((m, i) => {
    if (WHITE.includes((m + 1) % 12) || m + 1 >= low + 24) return;
    blacks.push({ midi: m + 1, left: ((i + 1) / whites.length) * 100 });
  });
  const label = (m: number) => `${NOTE_NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
  return (
    <div className="kb" role="group" aria-label={`${sound.name} keyboard`}>
      {whites.map((m) => (
        <button key={m} className={`wk ${used.has(m) ? "hit" : ""}`} onPointerDown={() => onPlay(m)} aria-label={label(m)}>
          {(m % 12 === 0 || used.has(m)) && <em>{label(m)}</em>}
        </button>
      ))}
      {blacks.map((b) => (
        <button
          key={b.midi}
          className={`bk ${used.has(b.midi) ? "hit" : ""}`}
          style={{ left: `${b.left}%` }}
          onPointerDown={() => onPlay(b.midi)}
          aria-label={label(b.midi)}
        />
      ))}
    </div>
  );
}

/** With no sound selected, the inspector shows what Kitchen heard in the take. */
function Heard({ beat, song }: { beat: Beat | null; song: Song | null }) {
  return (
    <aside className="insp" aria-label="What Kitchen heard">
      <div className="heard">
        {beat && song ? (
          <>
            <h2>What it heard</h2>
            <p>Kitchen keeps your take as notes and hits, so every recipe is built around them.</p>
            <dl>
              <dt>Tempo you played</dt>
              <dd>{beat.analysis.bpm} bpm</dd>
              <dt>Hits</dt>
              <dd>{beat.analysis.drums.length}</dd>
              <dt>Notes</dt>
              <dd>{beat.analysis.melody.length}</dd>
              <dt>Key</dt>
              <dd>{beat.analysis.key ? keyName(beat.analysis.key) : `none, using ${keyName(song.key)}`}</dd>
              <dt>Recipe</dt>
              <dd>
                {STYLES[song.style].name} at {song.bpm} bpm
              </dd>
            </dl>
          </>
        ) : (
          <>
            <h2>How it works</h2>
            <p>Record up to 8 seconds of humming, tapping or beatboxing. Kitchen finds the hits, the tune, the tempo and the key, then cooks chords, bass and drums around them.</p>
          </>
        )}
      </div>
      <div className="hr" />
      <div className="heard">
        <h2>Your Pantry</h2>
        <p>Switch the dock to “Save as sound” and record one sound, like a cup hit or a hum. Then drag it onto a drum lane or the melody to play your beat with it.</p>
      </div>
      <div className="heard">
        <dl>
          <dt>Record</dt>
          <dd>
            <kbd>R</kbd> hold
          </dd>
          <dt>Play or stop</dt>
          <dd>
            <kbd>Space</kbd>
          </dd>
          <dt>Recipes</dt>
          <dd>
            <kbd>1</kbd>–<kbd>4</kbd>
          </dd>
          <dt>Undo</dt>
          <dd>
            <kbd>⌘Z</kbd>
          </dd>
          <dt>Export</dt>
          <dd>
            <kbd>E</kbd>
          </dd>
        </dl>
      </div>
    </aside>
  );
}
