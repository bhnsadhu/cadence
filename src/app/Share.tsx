import { useEffect, useRef, useState } from "react";
import { songOf } from "../engine/beat";
import { keyName } from "../engine/theory";
import { makeLoop } from "../share/loop";
import { writeMidi } from "../share/midi";
import { Preview, type PreviewState } from "../share/preview";
import { Icon, Ring } from "./bits";
import { madeOf, sentence, withArticle } from "./names";
import { session, type State } from "./session";

/** Hands a file to the browser's downloads. */
function save(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = safe(name);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** File systems don't take these. */
const safe = (name: string) => name.replace(/[\\/:*?"<>|]+/g, "");
const ending = (file: Blob) => (file.type.includes("webm") ? "webm" : "mp4");

/** Phones have a menu that leads straight into the apps. On a computer the file is what people need. */
function hasShareMenu(): boolean {
  if (!matchMedia("(pointer: coarse)").matches || !navigator.canShare) return false;
  return navigator.canShare({ files: [new File(["clip"], "clip.mp4", { type: "video/mp4" })] });
}

/** The sheet where a beat leaves the page: as a clip to post, or as files for other music apps. */
export function Share({ s }: { s: State }) {
  const beat = s.beat!;
  const song = songOf(beat);
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<Preview | null>(null);
  const [p, setP] = useState<PreviewState | null>(null);
  /** They pressed the button before the file was ready. */
  const [wanted, setWanted] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [menu] = useState(hasShareMenu);

  const made = `Made out of ${beat.justMine ? "nothing but " : ""}${sentence(beat.names)}`;
  const forApps = `${made}, ${song.bpm} bpm ${keyName(song.key)}`;

  useEffect(() => {
    dialog.current!.showModal();
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const one = new Preview(canvas.current!, beat, s.has, session.source()!, session.player.bank, setP);
    preview.current = one;
    void one.open(!still);
    return () => one.close();
  }, []);

  const tell = (what: string) => {
    setDone(what);
    setTimeout(() => setDone((now) => (now === what ? null : now)), 2000);
  };

  const download = () => {
    if (!p?.file) return;
    save(p.file, `${made}.${ending(p.file)}`);
    tell("clip");
  };

  const take = () => {
    if (!p?.file) return setWanted(true);
    setWanted(false);
    if (!menu) return download();
    preview.current?.pause();
    const file = new File([p.file], safe(`${made}.${ending(p.file)}`), { type: p.file.type });
    // They can close the menu again, and that is fine.
    navigator.share({ files: [file] }).catch(() => {});
  };

  // They asked for it, and now it is there. If the menu wants a fresh tap, the button is back to give it one.
  useEffect(() => {
    if (wanted && p?.file) take();
  }, [wanted, p?.file]);

  const first = madeOf(beat.names)[0]?.name ?? "hum";
  const making = wanted && !p?.file && !p?.failed;
  return (
    <dialog ref={dialog} className="share" aria-label="Share this beat" onClose={() => session.closeShare()}>
      <button type="button" className="reel" aria-label={p?.playing ? "Pause the clip" : "Play the clip"} onClick={() => preview.current?.toggle()}>
        <canvas ref={canvas} aria-hidden="true" />
        {p && !p.playing && (
          <span className="again">
            <Icon name="play" size={44} />
          </span>
        )}
      </button>
      <div className="ways">
        <h2>They won’t believe it was {withArticle(first)}.</h2>
        <p>This {p ? `${Math.round(p.seconds)} second ` : ""}clip shows how you made it, with your real sounds. It fits TikTok, Reels and Shorts.</p>
        <div className="row">
          {p?.failed ? (
            <p role="alert">This browser can’t make videos. The newest Chrome, Edge and Safari can.</p>
          ) : (
            <button type="button" className="main dark" onClick={take}>
              {making ? <Ring part={p?.part ?? 0} /> : <Icon name={done === "clip" ? "check" : menu ? "send" : "down"} size={26} />}
              <span aria-live="polite">{making ? "Making it" : done === "clip" ? "Saved" : menu ? "Share the clip" : "Save the clip"}</span>
            </button>
          )}
          {menu && p?.file && (
            <button type="button" className="plain" onClick={download}>
              Save it
            </button>
          )}
        </div>
        <div className="row small">
          <span>For other music apps:</span>
          <button
            type="button"
            className="plain"
            onClick={async () => {
              save(await makeLoop(beat, session.player.bank, s.has), `${forApps}.wav`);
              tell("wav");
            }}
          >
            {done === "wav" ? "Saved" : "WAV loop"}
          </button>
          <button
            type="button"
            className="plain"
            onClick={() => {
              save(writeMidi(beat), `${forApps}.mid`);
              tell("midi");
            }}
          >
            {done === "midi" ? "Saved" : "MIDI"}
          </button>
        </div>
      </div>
      <button type="button" className="shut" aria-label="Close" onClick={() => dialog.current?.close()}>
        <Icon name="close" size={28} />
      </button>
    </dialog>
  );
}
