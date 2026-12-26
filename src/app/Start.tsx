import { useRef } from "react";
import { FIELD } from "../score/palette";
import { Music } from "./bits";
import { capital, sentence } from "./names";
import { session, type State } from "./session";

export function Start({ s }: { s: State }) {
  const file = useRef<HTMLInputElement>(null);
  return (
    <main className="screen">
      <h1 className="big">{s.problem ? s.problem.title : "Make a beat out of anything."}</h1>
      <p className="sub" role={s.problem ? "alert" : undefined}>
        {s.problem ? s.problem.help : "Hum, knock on the desk, snap your fingers. Cadence finds the tempo and the key, and builds the rest."}
      </p>
      <div className="go">
        <button type="button" className="main" onClick={() => void session.record()}>
          <i className="red" aria-hidden="true" />
          Record
        </button>
        <button type="button" className="plain" onClick={() => void session.example()}>
          Play the example
        </button>
        <button type="button" className="plain" onClick={() => file.current?.click()}>
          Open a voice memo
        </button>
        <input
          ref={file}
          type="file"
          accept="audio/*,.m4a,.mp3,.wav"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void session.openFile(f);
          }}
        />
        {s.saved.length === 0 && <p className="note">Nothing leaves your computer.</p>}
      </div>
      {s.saved.length > 0 && (
        <ul className="tiles" aria-label="Your beats">
          {s.saved.slice(0, 5).map((b) => {
            const made = capital(sentence(b.beat.names));
            return (
              <li key={b.id}>
                <button type="button" style={{ background: FIELD[b.beat.style] }} onClick={() => void session.reopen(b)}>
                  {made}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}

const LONGEST = 8;

export function Listening({ s }: { s: State }) {
  const waiting = s.recorded === null;
  return (
    <main className="screen">
      <h1 className="big" aria-live="polite">
        <Music>{s.caption}</Music>
      </h1>
      {s.screen === "listening" && s.recorded !== null && (
        <div className="go">
          {/* On the way down, so the sound of the click is not in the recording. */}
          <button type="button" className="main" autoFocus onPointerDown={() => session.finishRecording()} onClick={() => session.finishRecording()}>
            <svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true">
              <circle cx="17" cy="17" r="14.5" fill="none" stroke="#0002" strokeWidth="4" />
              <circle
                cx="17"
                cy="17"
                r="14.5"
                fill="none"
                stroke="#ff2d20"
                strokeWidth="4"
                strokeLinecap="round"
                pathLength="1"
                strokeDasharray={`${Math.min(1, (s.recorded ?? 0) / LONGEST)} 1`}
                transform="rotate(-90 17 17)"
              />
              <rect x="11.5" y="11.5" width="11" height="11" rx="2.5" />
            </svg>
            Stop
          </button>
          <button type="button" className="plain" onClick={() => session.cancel()}>
            Cancel
          </button>
        </div>
      )}
      {s.screen === "listening" && waiting && (
        <div className="go">
          <button type="button" className="plain" onClick={() => session.cancel()}>
            Cancel
          </button>
        </div>
      )}
    </main>
  );
}
