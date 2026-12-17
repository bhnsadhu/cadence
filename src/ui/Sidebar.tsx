import type { CSSProperties } from "react";
import { ago, recipeTempo, type Beat } from "../app/beat";
import { colorOf, soundPeaks, type PantrySound } from "../app/pantry";
import { STYLES, STYLE_ORDER } from "../engine/styles";
import type { StyleId } from "../engine/types";
import { Wave } from "./Wave";

export const SOUND_MIME = "application/x-kitchen-sound";

export function Sidebar({
  beats,
  current,
  sounds,
  selectedSound,
  onNew,
  onOpen,
  onDelete,
  onSelectSound,
  onAddSound,
  onStyle,
}: {
  beats: Beat[];
  current: Beat | null;
  sounds: PantrySound[];
  selectedSound: string | null;
  onNew(): void;
  onOpen(id: string): void;
  onDelete(id: string): void;
  onSelectSound(id: string): void;
  onAddSound(): void;
  onStyle(s: StyleId): void;
}) {
  const sorted = [...beats].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <aside className="side" aria-label="Library">
      <div className="brand">
        <span className="logo" aria-hidden="true" />
        Kitchen
      </div>
      <button className="new" onClick={onNew}>
        <span>New beat</span>
        <kbd>N</kbd>
      </button>

      <div className="sec">Beats</div>
      {sorted.length === 0 && <p className="hint">Your beats show up here.</p>}
      {sorted.map((b) => (
        <div className="row" key={b.id}>
          <button
            className={`it ${current?.id === b.id ? "on" : ""}`}
            onClick={() => onOpen(b.id)}
            aria-current={current?.id === b.id ? "true" : undefined}
          >
            <span className="sw" style={{ "--c": b.color } as CSSProperties} />
            <span className="label">{b.name}</span>
            <small>{ago(b.updatedAt)}</small>
          </button>
          <button className="x" onClick={() => onDelete(b.id)} aria-label={`Delete ${b.name}`} title="Delete">
            ×
          </button>
        </div>
      ))}

      <div className="sec">
        <span>Pantry · your sounds</span>
        <button onClick={onAddSound} aria-label="Record a sound for the Pantry" title="Record a sound">
          +
        </button>
      </div>
      {sounds.length === 0 && <p className="hint">Record a cup hit or a hum to keep it here.</p>}
      {sounds.map((s) => (
        <button
          key={s.id}
          className={`it ${selectedSound === s.id ? "on" : ""}`}
          onClick={() => onSelectSound(s.id)}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(SOUND_MIME, s.id);
            e.dataTransfer.effectAllowed = "copy";
          }}
          aria-pressed={selectedSound === s.id}
        >
          <span className="sw" style={{ "--c": colorOf(s) } as CSSProperties} />
          <span className="label">{s.name}</span>
          <Wave peaks={soundPeaks(s, 12)} width={40} height={14} color={colorOf(s)} />
        </button>
      ))}

      <div className="sec">Recipes</div>
      {STYLE_ORDER.map((id, i) => (
        <button
          key={id}
          className={`it ${current?.style === id ? "on" : ""}`}
          onClick={() => onStyle(id)}
          disabled={!current}
          aria-pressed={current?.style === id}
          title={`${STYLES[id].name} (${i + 1})`}
        >
          {STYLES[id].name}
          <small className="num">{recipeTempo(current, id)}</small>
        </button>
      ))}

      <div className="foot">Everything runs in your browser.</div>
    </aside>
  );
}
