import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { DRUM_COLOR, DRUM_KINDS, DRUM_LABEL, LAYER_COLOR, visibleLanes, type Beat } from "../app/beat";
import type { PantrySound } from "../app/pantry";
import { NOTE_NAMES } from "../engine/theory";
import type { Analysis, DrumKind, Layer, Song } from "../engine/types";
import { STEPS_PER_BAR } from "../engine/types";
import { SOUND_MIME } from "./Sidebar";
import { Wave } from "./Wave";

const pct = (v: number) => `${v * 100}%`;

export interface LaneActions {
  onToggleStep(kind: DrumKind, step: number): void;
  onMute(layer: Layer): void;
  onDrumSound(kind: DrumKind, soundId: string | null): void;
  onMelodySound(soundId: string | null): void;
  onAddLane(kind: DrumKind): void;
  onDropSound(soundId: string): void;
}

export function Lanes({
  beat,
  song,
  sounds,
  position,
  getPosition,
  actions,
}: {
  beat: Beat;
  song: Song;
  sounds: PantrySound[];
  /** Whole 16th step under the playhead, -1 when stopped. */
  position: number;
  /** Fractional position, read every frame for a smooth playhead. */
  getPosition(): number;
  actions: LaneActions;
}) {
  const total = song.bars * STEPS_PER_BAR;
  const lanes = visibleLanes(beat, song);
  const missing = DRUM_KINDS.filter((k) => !lanes.includes(k));
  const soundName = (id: string | null | undefined) => sounds.find((s) => s.id === id)?.name;

  return (
    <div className="board-inner" style={{ "--steps": total } as CSSProperties}>
      <Ruler bars={song.bars} />
      <div className="lanes">
        <TakeLane beat={beat} analysis={beat.analysis} />

        <div className={`track ${beat.mutes.melody ? "muted" : ""}`}>
          <TrackHead
            layer="melody"
            name="Melody"
            muted={beat.mutes.melody}
            onMute={() => actions.onMute("melody")}
            sub={
              <>
                played by
                <SoundSelect
                  label="Melody sound"
                  value={beat.melodySound}
                  sounds={sounds}
                  fallback="Recipe lead"
                  onChange={actions.onMelodySound}
                />
              </>
            }
          />
          <Dropzone onDrop={(id) => actions.onMelodySound(id)} className="roll-wrap">
            <PianoRoll notes={song.melody} total={total} bars={song.bars} position={position} />
          </Dropzone>
        </div>

        <div className={`track ${beat.mutes.chords ? "muted" : ""}`}>
          <TrackHead layer="chords" name="Chords" muted={beat.mutes.chords} onMute={() => actions.onMute("chords")} sub="auto, from your melody" />
          <div className="strip" aria-label="Chords">
            {mergeChords(song).map((c, i) => (
              <div
                key={i}
                className={`cb ${position >= c.step && position < c.step + c.length ? "now" : ""}`}
                style={{ left: `calc(${pct(c.step / total)} + 1px)`, width: `calc(${pct(c.length / total)} - 3px)` }}
              >
                {c.name}
              </div>
            ))}
          </div>
        </div>

        <div className={`track ${beat.mutes.bass ? "muted" : ""}`}>
          <TrackHead layer="bass" name="Bass" muted={beat.mutes.bass} onMute={() => actions.onMute("bass")} sub="auto, under the chords" />
          <div className="strip" aria-label="Bass">
            {song.bass.map((n, i) => (
              <div
                key={i}
                className={`bb ${position >= n.step && position < n.step + n.length ? "now" : ""}`}
                style={{ left: `calc(${pct(n.step / total)} + 1px)`, width: `calc(${pct(n.length / total)} - 3px)` }}
              >
                {n.length / total > 0.03 ? NOTE_NAMES[n.midi % 12] : ""}
              </div>
            ))}
          </div>
        </div>

        <div className={`drumhead ${beat.mutes.drums ? "muted" : ""}`}>
          <button className="tname" onClick={() => actions.onMute("drums")} aria-pressed={!beat.mutes.drums} title="Turn drums on or off">
            Drums
          </button>
          <small>· {beat.mutes.drums ? "muted" : "your hits, on the grid. Click a step to change it."}</small>
        </div>
        {lanes.map((kind) => (
          <div className={`track drum ${beat.mutes.drums ? "muted" : ""}`} key={kind}>
            <div className="th">
              <Dropzone onDrop={(id) => actions.onDrumSound(kind, id)} chip color={DRUM_COLOR[kind]}>
                <span className="dot" />
                <div className="cn">
                  <b>{DRUM_LABEL[kind]}</b>
                  <SoundSelect
                    label={`${DRUM_LABEL[kind]} sound`}
                    value={beat.drumSounds[kind] ?? null}
                    sounds={sounds}
                    fallback="Recipe kit"
                    onChange={(id) => actions.onDrumSound(kind, id)}
                    title={soundName(beat.drumSounds[kind]) ?? "Recipe kit"}
                  />
                </div>
              </Dropzone>
            </div>
            <StepRow song={song} kind={kind} total={total} position={position} onToggle={actions.onToggleStep} />
          </div>
        ))}
        <div className="track">
          <div className="th" />
          <AddLane missing={missing} onAdd={actions.onAddLane} onDrop={actions.onDropSound} />
        </div>
      </div>
      <Playhead getPosition={getPosition} total={total} />
    </div>
  );
}

/** Moves itself every frame so the rest of the board only redraws once per 16th. */
function Playhead({ getPosition, total }: { getPosition(): number; total: number }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const p = getPosition();
      if (el.current) {
        el.current.style.display = p < 0 ? "none" : "block";
        el.current.style.setProperty("--p", String(Math.max(0, p) / total));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [getPosition, total]);
  return <div ref={el} className="playhead" style={{ display: "none" }} aria-hidden="true" />;
}

function Ruler({ bars }: { bars: number }) {
  const marks = [];
  for (let b = 0; b < bars; b++) {
    for (let q = 0; q < 4; q++) {
      const left = (b * 4 + q) / (bars * 4);
      marks.push(
        <span key={`${b}.${q}`} className={q === 0 ? "bn" : "bt"} style={{ left: pct(left) }}>
          {q === 0 ? b + 1 : ""}
        </span>,
      );
    }
  }
  return (
    <div className="ruler" aria-hidden="true">
      {marks}
    </div>
  );
}

function TrackHead({
  layer,
  name,
  sub,
  muted,
  onMute,
}: {
  layer: Layer;
  name: string;
  sub: ReactNode;
  muted: boolean;
  onMute(): void;
}) {
  return (
    <div className="th">
      <button className="tname" onClick={onMute} aria-pressed={!muted} title={`Turn ${name.toLowerCase()} ${muted ? "on" : "off"}`}>
        <span className="sw" style={{ background: LAYER_COLOR[layer] }} />
        {name}
        {muted && <small>muted</small>}
      </button>
      <div className="tsub">{sub}</div>
    </div>
  );
}

function SoundSelect({
  label,
  value,
  sounds,
  fallback,
  onChange,
  title,
}: {
  label: string;
  value: string | null;
  sounds: PantrySound[];
  fallback: string;
  onChange(id: string | null): void;
  title?: string;
}) {
  return (
    <select aria-label={label} title={title} value={value ?? ""} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{fallback}</option>
      {sounds.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}

function soundFrom(e: DragEvent): string | null {
  return e.dataTransfer.types.includes(SOUND_MIME) ? e.dataTransfer.getData(SOUND_MIME) || null : null;
}

/** Accepts a Pantry sound dragged from the sidebar. */
function Dropzone({
  onDrop,
  children,
  chip,
  color,
  className,
}: {
  onDrop(id: string): void;
  children: ReactNode;
  chip?: boolean;
  color?: string;
  className?: string;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`${chip ? "chip" : ""} ${className ?? ""} ${over && chip ? "drop" : ""}`}
      style={color ? ({ "--c": color } as CSSProperties) : undefined}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(SOUND_MIME)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = soundFrom(e);
        if (id) {
          e.preventDefault();
          onDrop(id);
        }
      }}
    >
      {children}
    </div>
  );
}

function TakeLane({ beat, analysis }: { beat: Beat; analysis: Analysis }) {
  const total = analysis.bars * STEPS_PER_BAR;
  const hits = analysis.drums.length;
  const notes = analysis.melody.length;
  return (
    <div className="track">
      <div className="th">
        <div className="tname">
          <span className="sw" style={{ background: "#9AA0AA" }} />
          Your take
        </div>
        <div className="tsub num">
          {beat.take ? `${beat.take.seconds.toFixed(1)} s · ` : "example · "}
          {hits} {hits === 1 ? "hit" : "hits"} · {notes} {notes === 1 ? "note" : "notes"}
        </div>
      </div>
      <div className="take" aria-label={`Your take: ${hits} hits and ${notes} notes heard`}>
        {beat.take ? (
          <Wave peaks={beat.take.peaks} width={640} height={40} color="#9AA0AA" bar={3} opacity={0.75} stretch />
        ) : (
          <span className="none">No recording, this is the built-in example.</span>
        )}
        {analysis.drums.map((d, i) => (
          <b key={`d${i}`} style={{ left: pct(d.step / total), background: DRUM_COLOR[d.kind] }} />
        ))}
        {analysis.melody.map((n, i) => (
          <u key={`n${i}`} style={{ left: pct(n.step / total), width: `calc(${pct(n.length / total)} - 3px)` }} />
        ))}
      </div>
    </div>
  );
}

function PianoRoll({ notes, total, bars, position }: { notes: Song["melody"]; total: number; bars: number; position: number }) {
  if (notes.length === 0) {
    return (
      <div className="roll" aria-label="Melody: none heard">
        <div className="take" style={{ border: 0, height: "100%", background: "transparent" }}>
          <span className="none">No melody heard. Hum on your next take to add one.</span>
        </div>
      </div>
    );
  }
  const lo = Math.min(...notes.map((n) => n.midi)) - 1;
  const hi = Math.max(...notes.map((n) => n.midi)) + 1;
  const rows = Math.max(7, hi - lo + 1);
  const top = hi;
  return (
    <div className="roll" aria-label={`Melody: ${notes.map((n) => NOTE_NAMES[n.midi % 12]).join(" ")}`}>
      <div className="grid" aria-hidden="true">
        {Array.from({ length: rows }, (_, r) => (
          <i key={r} className="row-line" style={{ top: pct((r + 1) / rows) }} />
        ))}
        {Array.from({ length: bars * 4 }, (_, q) => (q === 0 ? null : <i key={`q${q}`} className="bar-line" style={{ left: pct(q / (bars * 4)), opacity: q % 4 === 0 ? 1 : 0.5 }} />))}
      </div>
      {notes.map((n, i) => (
        <div
          key={i}
          className={`note ${position >= n.step ? "played" : ""}`}
          style={{
            left: `calc(${pct(n.step / total)} + 1px)`,
            width: `calc(${pct(n.length / total)} - 3px)`,
            top: `calc(${pct((top - n.midi) / rows)} + 1px)`,
            height: `calc(${pct(1 / rows)} - 1px)`,
          }}
        >
          {n.length / total > 0.03 ? NOTE_NAMES[n.midi % 12] : ""}
        </div>
      ))}
    </div>
  );
}

function StepRow({
  song,
  kind,
  total,
  position,
  onToggle,
}: {
  song: Song;
  kind: DrumKind;
  total: number;
  position: number;
  onToggle(kind: DrumKind, step: number): void;
}) {
  const on = new Set(song.drums.filter((d) => d.kind === kind).map((d) => Math.floor(d.step)));
  const now = position < 0 ? -1 : Math.floor(position);
  return (
    <div
      className="steps"
      role="group"
      aria-label={`${DRUM_LABEL[kind]} steps`}
      style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))`, "--c": DRUM_COLOR[kind] } as CSSProperties}
    >
      {Array.from({ length: total }, (_, s) => (
        <button
          key={s}
          className={[s % 4 === 0 ? "beat" : "", s % STEPS_PER_BAR === 0 && s > 0 ? "bar" : "", on.has(s) ? "on" : "", s === now ? "now" : ""].join(" ")}
          aria-pressed={on.has(s)}
          aria-label={`${DRUM_LABEL[kind]}, bar ${Math.floor(s / 16) + 1}, step ${(s % 16) + 1}`}
          onClick={() => onToggle(kind, s)}
        />
      ))}
    </div>
  );
}

function AddLane({ missing, onAdd, onDrop }: { missing: DrumKind[]; onAdd(k: DrumKind): void; onDrop(id: string): void }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`addlane ${over ? "drop" : ""}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(SOUND_MIME)) return;
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = soundFrom(e);
        if (id) {
          e.preventDefault();
          onDrop(id);
        }
      }}
    >
      + Add a lane <span>· drag a sound from your Pantry</span>
      {missing.length > 0 && (
        <span className="kinds">
          {missing.map((k) => (
            <button key={k} onClick={() => onAdd(k)} aria-label={`Add a ${DRUM_LABEL[k]} lane`}>
              {DRUM_LABEL[k]}
            </button>
          ))}
        </span>
      )}
    </div>
  );
}

/** Joins repeated chords into one block so the strip reads like a chart. */
function mergeChords(song: Song) {
  const out: { step: number; length: number; name: string }[] = [];
  for (const c of song.chords) {
    const last = out[out.length - 1];
    if (last && last.name === c.name && last.step + last.length === c.step) last.length += c.length;
    else out.push({ step: c.step, length: c.length, name: c.name });
  }
  return out;
}
