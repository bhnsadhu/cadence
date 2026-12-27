import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { FIELD, STAGE } from "../score/palette";
import { Stage } from "../score/stage";
import { Icon, Mark } from "./bits";
import { Editor } from "./Editor";
import { session } from "./session";
import { Share } from "./Share";
import { Gift, Listening, Start } from "./Start";
import "./app.css";

export default function App() {
  const s = useSyncExternalStore(session.subscribe, session.snapshot);
  const canvas = useRef<HTMLCanvasElement>(null);
  const score = useRef<HTMLDivElement>(null);

  // Before the first paint, so no button can be pressed before it works.
  useLayoutEffect(() => {
    const stage = new Stage(canvas.current!);
    session.attach(stage, score.current!);
    return () => {
      session.detach();
      stage.close();
    };
  }, []);

  useEffect(() => {
    const color = s.field ? FIELD[s.field] : STAGE;
    document.documentElement.style.setProperty("--ground", color);
    document.documentElement.classList.toggle("colored", s.field !== null);
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", color);
  }, [s.field]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.target instanceof HTMLInputElement) return;
      const { screen, gift } = session.state;
      if (gift) {
        if (e.key === "Escape" && screen === "listening") session.cancel();
        if (e.key !== " " || screen === "snap" || (e.target as Element).closest("a, button")) return;
        e.preventDefault();
        return screen === "start" ? void session.openGift() : session.cancel();
      }
      if (screen === "start" && e.key === "r") void session.record();
      if (screen !== "listening") return;
      if (e.key === " " || e.key === "r") {
        e.preventDefault();
        session.finishRecording();
      }
      if (e.key === "Escape") session.cancel();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  return (
    <>
      <canvas ref={canvas} className="stage" aria-hidden="true" />
      <div ref={score} className="area" />
      <header className="top">
        <button type="button" className="mark" aria-label="Cadence, start page" onClick={() => session.home()}>
          <Mark />
          cadence
        </button>
        {s.screen === "start" && !s.gift && (
          <a href="https://github.com/bhnsadhu/cadence" rel="noopener">
            GitHub
          </a>
        )}
        {s.screen === "beat" && (
          <div className="tools">
            <button type="button" aria-label="Undo" disabled={!s.canUndo} onClick={() => session.undo()}>
              <Icon name="undo" />
            </button>
            <button type="button" aria-label="Redo" disabled={!s.canRedo} onClick={() => session.redo()}>
              <Icon name="redo" />
            </button>
            {s.closeup ? (
              <button type="button" className="give" onClick={() => session.goBackOut()}>
                Done
              </button>
            ) : (
              <button type="button" className="give" onClick={() => session.share()}>
                Share
              </button>
            )}
          </div>
        )}
      </header>
      {s.gift && <Gift s={s} />}
      {!s.gift && s.screen === "start" && <Start s={s} />}
      {!s.gift && (s.screen === "listening" || s.screen === "snap") && <Listening s={s} />}
      {s.screen === "beat" && s.beat && <Editor s={s} />}
      {s.sharing && s.beat && <Share s={s} />}
    </>
  );
}
