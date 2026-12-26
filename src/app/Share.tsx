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

/** Phones have a menu that leads straight into the apps. On a computer the file or the link is what people need. */
function shareMenu(): { link: boolean; clip: boolean } {
  if (!matchMedia("(pointer: coarse)").matches || !navigator.canShare) return { link: false, clip: false };
  return { link: navigator.canShare({ url: location.href }), clip: navigator.canShare({ files: [new File(["clip"], "clip.mp4", { type: "video/mp4" })] }) };
}

/** Takes the promise of a text, because a browser only lets a page copy right after a tap. */
async function copy(text: Promise<string>): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((t) => new Blob([t], { type: "text/plain" })) })]);
  } catch {
    await navigator.clipboard.writeText(await text).catch(async () => void window.prompt("Copy this link:", await text));
  }
}

/** The sheet where a beat leaves the page: as a clip to post, or as files for other music apps. */
export function Share({ s }: { s: State }) {
  const beat = s.beat!;
  const song = songOf(beat);
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const preview = useRef<Preview | null>(null);
  const [p, setP] = useState<PreviewState | null>(null);
  /** What they pressed before the file was ready. */
  const [wanted, setWanted] = useState<"share" | "save" | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [menu] = useState(shareMenu);
  const link = useRef<Promise<string>>(null);

  const made = `Made out of ${beat.justMine ? "nothing but " : ""}${sentence(beat.names)}`;
  const forApps = `${made}, ${song.bpm} bpm ${keyName(song.key)}`;

  useEffect(() => {
    dialog.current!.showModal();
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const one = new Preview(canvas.current!, beat, s.has, session.source()!, session.player.bank, setP);
    preview.current = one;
    // First what they are looking at. Then both things they can take with them, so neither has to be waited for.
    const ready = one.open(!calm);
    void ready.then(() => one.make());
    link.current = ready.then(() => session.link());
    link.current.catch(() => (link.current = null));
    return () => one.close();
  }, []);

  const tell = (what: string) => {
    setDone(what);
    setTimeout(() => setDone((now) => (now === what ? null : now)), 2000);
  };

  const take = (how: "share" | "save") => {
    if (!p?.file) return setWanted(how);
    setWanted(null);
    const name = `${made}.${ending(p.file)}`;
    if (how === "save") {
      save(p.file, name);
      return tell("clip");
    }
    preview.current?.pause();
    // They can close the menu again, and that is fine.
    navigator.share({ files: [new File([p.file], safe(name), { type: p.file.type })] }).catch(() => {});
  };

  const send = async () => {
    const url = (link.current ??= session.link());
    if (!menu.link) return copy(url).then(() => tell("link"));
    preview.current?.pause();
    await navigator.share({ text: `${made}.`, url: await url }).catch(() => {});
  };

  // They asked for it, and now it is there. If the menu wants a fresh tap, the button is back to give it one.
  useEffect(() => {
    if (wanted && p?.file) take(wanted);
  }, [wanted, p?.file]);

  const first = madeOf(beat.names)[0]?.name ?? "hum";
  const making = wanted !== null && !p?.file && !p?.failed;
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
        <p>
          The clip shows how {s.guest ? "it was made" : "you made it"} and fits TikTok, Reels and Shorts. The link opens the beat, ready to play and remix.
        </p>
        <div className="row">
          {p?.failed ? (
            <p role="alert">This browser can’t make videos. The newest Chrome, Edge and Safari can.</p>
          ) : (
            <button type="button" className="main dark" onClick={() => take(menu.clip ? "share" : "save")}>
              {making ? <Ring part={p?.part ?? 0} /> : <Icon name={menu.clip ? "send" : done === "clip" ? "check" : "down"} size={26} />}
              <span aria-live="polite">{making ? "Making it" : menu.clip ? "Share clip" : done === "clip" ? "Saved" : "Save clip"}</span>
            </button>
          )}
          <button type="button" className="main light" onClick={() => void send()}>
            <Icon name={done === "link" ? "check" : "link"} size={26} />
            <span aria-live="polite">{done === "link" ? "Copied" : menu.link ? "Send link" : "Copy link"}</span>
          </button>
        </div>
        <div className="row small">
          <span>{menu.clip ? "Save as:" : "For other music apps:"}</span>
          {menu.clip && !p?.failed && (
            <button type="button" className="plain" onClick={() => take("save")}>
              {done === "clip" ? "Saved" : "Video"}
            </button>
          )}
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
