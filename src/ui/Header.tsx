import { useEffect, useState } from "react";
import { positionLabel, type Beat } from "../app/beat";
import { STYLES } from "../engine/styles";
import { keyName } from "../engine/theory";
import type { Song } from "../engine/types";
import { PlayIcon, StopIcon } from "./Wave";

export function Header({
  beat,
  song,
  playing,
  position,
  canUndo,
  exporting,
  onRename,
  onBpm,
  onPlay,
  onUndo,
  onExport,
}: {
  beat: Beat | null;
  song: Song | null;
  playing: boolean;
  position: number;
  canUndo: boolean;
  exporting: boolean;
  onRename(name: string): void;
  onBpm(bpm: number): void;
  onPlay(): void;
  onUndo(): void;
  onExport(): void;
}) {
  const [name, setName] = useState(beat?.name ?? "");
  const [bpm, setBpm] = useState(String(song?.bpm ?? ""));
  useEffect(() => setName(beat?.name ?? ""), [beat?.id, beat?.name]);
  useEffect(() => setBpm(String(song?.bpm ?? "")), [song?.bpm]);

  const commitBpm = () => {
    const v = Number(bpm);
    if (song && Number.isFinite(v) && v > 0 && v !== song.bpm) onBpm(v);
    else setBpm(String(song?.bpm ?? ""));
  };

  return (
    <header className="top">
      <div className="crumb">
        Beats /
        {beat ? (
          <input
            aria-label="Beat name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => onRename(name)}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur();
              if (e.key === "Escape") {
                setName(beat.name);
                (e.target as HTMLInputElement).blur();
              }
            }}
            style={{ width: `${Math.max(6, name.length + 1)}ch` }}
          />
        ) : (
          <b style={{ color: "var(--tx)", fontWeight: 500, marginLeft: 4 }}>New beat</b>
        )}
      </div>
      {beat && song && (
        <div className="pills">
          <span className="pill">
            <em>Recipe</em>
            {STYLES[song.style].name}
          </span>
          <label className="pill num">
            <em>Tempo</em>
            <input
              type="number"
              min={50}
              max={180}
              value={bpm}
              aria-label="Tempo in BPM"
              onChange={(e) => setBpm(e.target.value)}
              onBlur={commitBpm}
              onKeyDown={(e) => {
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                  e.preventDefault();
                  onBpm(song.bpm + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
                }
              }}
            />
          </label>
          <span className="pill">
            <em>Key</em>
            {keyName(song.key)}
          </span>
          <span className="pill num">
            <em>Loop</em>
            {song.bars} bars
          </span>
        </div>
      )}
      <div className="transport">
        <button
          className="tb play"
          onClick={onPlay}
          disabled={!song}
          aria-label={playing ? "Stop (Space)" : "Play (Space)"}
          title={playing ? "Stop (Space)" : "Play (Space)"}
        >
          {playing ? <StopIcon /> : <PlayIcon />}
        </button>
        <span className="time" aria-label="Position">
          {positionLabel(position)}
        </span>
        <button className="btn" onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z)">
          Undo
        </button>
        <button className="btn pri" onClick={onExport} disabled={!song || exporting} title="Download a WAV (E)">
          {exporting ? "Cooking…" : "Export"}
        </button>
      </div>
    </header>
  );
}
