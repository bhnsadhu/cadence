import { useRef } from "react";
import { FIELD } from "../score/palette";
import { Icon, Music, Ring, useFit } from "./bits";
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
      <div ref={session.roomRef} className="room" />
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
        {s.saved.length === 0 && <p className="note">Nothing leaves your device.</p>}
      </div>
      {s.saved.length > 0 && (
        <ul className="tiles" aria-label="Your beats">
          {s.saved.slice(0, 5).map((b) => {
            const made = capital(sentence(b.beat.names));
            return (
              <li key={b.id}>
                <button type="button" style={{ background: FIELD[b.beat.style] }} onClick={() => void session.reopen(b)}>
                  <span>{made}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}

/** A beat that came in a link: what it is made of, how it was played, and then the beat itself. */
export function Gift({ s }: { s: State }) {
  const { names, justMine } = s.gift!;
  // An article, and the "and" before it, never end a line.
  const title = `A beat made out of ${justMine ? "nothing but " : ""}${sentence(names)}.`.replace(/\b(an?|and) /g, "$1\u00a0");
  const ref = useFit(title);
  const waiting = s.screen === "start";
  const snapping = s.screen === "snap";
  // Words and buttons that are gone keep their places, so the picture stays where it is.
  return (
    <main className="screen gift">
      <h1 ref={ref} className={snapping ? "big gone" : "big"}>
        {title}
      </h1>
      {snapping && (
        <p className="big now">
          <Music>{s.caption}</Music>
        </p>
      )}
      <p className={waiting ? "sub" : "sub gone"} role={s.problem ? "alert" : undefined}>
        {s.problem ? `${s.problem.title} ${s.problem.help}` : "Turn the sound up and press play."}
      </p>
      <div ref={session.roomRef} className="room" />
      <div className={snapping ? "go gone" : "go"}>
        <button type="button" className="main" onClick={() => (waiting ? void session.openGift() : session.cancel())}>
          <Icon name={waiting ? "play" : "stop"} size={26} />
          {waiting ? "Play it" : "Stop"}
        </button>
        <button type="button" className="plain" onClick={() => session.home()}>
          Make your own
        </button>
      </div>
    </main>
  );
}

const LONGEST = 8;

export function Listening({ s }: { s: State }) {
  const waiting = s.recorded === null;
  return (
    <main className={`screen ${s.screen}`}>
      <h1 className="big" aria-live="polite">
        <Music>{s.caption}</Music>
      </h1>
      <div ref={session.roomRef} className="room" />
      {s.screen === "listening" && s.recorded !== null && (
        <div className="go">
          {/* On the way down, so the sound of the click is not in the recording. */}
          <button type="button" className="main stop" autoFocus onPointerDown={() => session.finishRecording()} onClick={() => session.finishRecording()}>
            <Ring part={s.recorded / LONGEST} size={34}>
              <rect x="11.5" y="11.5" width="11" height="11" rx="2.5" />
            </Ring>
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
