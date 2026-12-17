import type { CSSProperties } from "react";

export type CaptureMode = "beat" | "sound";

export interface RecState {
  mode: CaptureMode;
  level: number;
  /** 0..1 of the time allowed for this take. */
  progress: number;
}

export function Dock({
  mode,
  rec,
  starting,
  error,
  onMode,
  onRecord,
}: {
  mode: CaptureMode;
  rec: RecState | null;
  starting: boolean;
  error: string | null;
  onMode(m: CaptureMode): void;
  onRecord(): void;
}) {
  const active = rec !== null;
  const title = active
    ? rec.mode === "beat"
      ? "Listening… let go of R or press stop"
      : "Listening for one sound…"
    : starting
      ? "Opening the mic…"
      : mode === "beat"
        ? "Hold R and make any sound"
        : "Hold R and make one sound";
  const sub = active
    ? rec.mode === "beat"
      ? "Up to 8 seconds. Hum the tune, tap the beat."
      : "A cup hit, a knock, a snap or a short hum."
    : mode === "beat"
      ? "Hum a tune, tap the desk, hit a cup."
      : "It goes in your Pantry, ready to play any lane.";

  return (
    <div className="dock" role="region" aria-label="Record">
      <button
        className={`recb ${active ? "on" : ""}`}
        onClick={onRecord}
        aria-label={active ? "Stop recording" : mode === "beat" ? "Record a beat (hold R)" : "Record a sound (hold R)"}
        style={{ "--lv": rec?.level ?? 0 } as CSSProperties}
      >
        <span className="ring" aria-hidden="true" />
        <i />
      </button>
      <div className="dk" aria-live="polite">
        <b>{title}</b>
        {error ? <span className="err">{error}</span> : <span>{sub}</span>}
        {active && (
          <div className="meter" aria-hidden="true">
            <i style={{ "--t": rec.progress } as CSSProperties} />
          </div>
        )}
      </div>
      <div className="seg" role="group" aria-label="What to record">
        <button aria-pressed={mode === "beat"} onClick={() => onMode("beat")} disabled={active}>
          Make a beat
        </button>
        <button aria-pressed={mode === "sound"} onClick={() => onMode("sound")} disabled={active}>
          Save as sound
        </button>
      </div>
    </div>
  );
}
