// Temporary test harness: no design yet. Exercises record -> analyze -> arrange -> play -> export.
import { useEffect, useRef, useState } from "react";
import { analyze } from "./engine/analyze";
import { arrange } from "./engine/arrange";
import { EXAMPLE } from "./engine/example";
import { STYLES, STYLE_ORDER } from "./engine/styles";
import { keyName } from "./engine/theory";
import type { Analysis, Layer, Song, StyleId } from "./engine/types";
import { LivePlayer, renderWav } from "./audio/player";
import { MicError, startRecording, type RecordingSession } from "./audio/recorder";

const MAX_SECONDS = 8;
const LAYERS: Layer[] = ["drums", "bass", "chords", "melody"];

export default function App() {
  const player = useRef<LivePlayer | null>(null);
  if (!player.current) player.current = new LivePlayer();
  const session = useRef<RecordingSession | null>(null);
  const [recording, setRecording] = useState(false);
  const [level, setLevel] = useState(0);
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [style, setStyle] = useState<StyleId>("lofi");
  const [song, setSong] = useState<Song | null>(null);
  const [bpm, setBpm] = useState(90);
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(-1);
  const [mutes, setMutes] = useState<Record<Layer, boolean>>({ drums: false, bass: false, chords: false, melody: false });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let raf = 0;
    const tick = () => {
      setStep(player.current!.currentStep());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => () => player.current?.dispose(), []);

  async function useAnalysis(a: Analysis, s: StyleId) {
    const next = arrange(a, s);
    setAnalysis(a);
    setSong(next);
    setBpm(next.bpm);
    await player.current!.load(next);
    await player.current!.play();
    setPlaying(true);
  }

  async function record() {
    setError(null);
    player.current!.stop();
    setPlaying(false);
    try {
      session.current = await startRecording(setLevel);
      setRecording(true);
      window.setTimeout(() => finish(), MAX_SECONDS * 1000);
    } catch (e) {
      setError(e instanceof MicError ? e.message : "Couldn't start recording.");
    }
  }

  async function finish() {
    const s = session.current;
    if (!s) return;
    session.current = null;
    setRecording(false);
    const take = s.stop();
    const a = analyze(take.samples, take.sampleRate);
    if (a.drums.length === 0 && a.melody.length === 0) {
      setError("Didn't catch anything. Get closer to the mic and try again.");
      return;
    }
    await useAnalysis(a, style);
  }

  async function changeStyle(s: StyleId) {
    setStyle(s);
    if (analysis) {
      const next = arrange(analysis, s);
      setSong(next);
      setBpm(next.bpm);
      await player.current!.load(next);
    }
  }

  async function download() {
    if (!song) return;
    const blob = await renderWav(song, bpm, mutes);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `cadence-${song.style}-${bpm}bpm.wav`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return (
    <main style={{ fontFamily: "system-ui", padding: 24, maxWidth: 900 }}>
      <h1>cadence (test harness)</h1>
      <p>
        <button onClick={recording ? finish : record}>{recording ? "Stop" : "Record"}</button>{" "}
        <button onClick={() => useAnalysis(EXAMPLE, style)}>Use example</button>{" "}
        {recording && <span>level {"█".repeat(Math.round(level * 20))}</span>}
      </p>
      {error && <p style={{ color: "crimson" }}>{error}</p>}
      <p>
        {STYLE_ORDER.map((s) => (
          <button key={s} onClick={() => changeStyle(s)} disabled={s === style}>
            {STYLES[s].name}
          </button>
        ))}
      </p>
      {song && (
        <>
          <p>
            <button
              onClick={async () => {
                if (playing) player.current!.stop();
                else await player.current!.play();
                setPlaying(!playing);
              }}
            >
              {playing ? "Stop" : "Play"}
            </button>{" "}
            BPM{" "}
            <input
              type="number"
              value={bpm}
              min={50}
              max={180}
              onChange={(e) => {
                const v = Number(e.target.value);
                setBpm(v);
                player.current!.setBpm(v);
              }}
            />{" "}
            {LAYERS.map((l) => (
              <label key={l} style={{ marginRight: 8 }}>
                <input
                  type="checkbox"
                  checked={!mutes[l]}
                  onChange={() => {
                    const m = { ...mutes, [l]: !mutes[l] };
                    setMutes(m);
                    player.current!.setMuted(l, m[l]);
                  }}
                />
                {l}
              </label>
            ))}
            <button onClick={download}>Download WAV</button>
          </p>
          <p>
            Key {keyName(song.key)} · {song.bars} bars · chords {song.chords.filter((c, i, arr) => i === 0 || c.name !== arr[i - 1].name || c.step % 16 === 0).map((c) => c.name).join(" ")}
          </p>
          <pre style={{ fontSize: 12, lineHeight: 1.3 }}>
            {(["kick", "snare", "hat", "openhat"] as const).map((k) => {
              let row = "";
              for (let s = 0; s < song.bars * 16; s++) {
                const hit = song.drums.some((d) => Math.floor(d.step) === s && d.kind === k);
                row += s === step ? "▼" : hit ? "■" : s % 4 === 0 ? "|" : "·";
              }
              return `${k.padEnd(8)}${row}\n`;
            })}
            {`melody  ${Array.from({ length: song.bars * 16 }, (_, s) => (song.melody.some((n) => Math.floor(n.step) <= s && s < n.step + n.length) ? "▬" : "·")).join("")}\n`}
            {`you     ${analysis ? `${analysis.drums.length} hits, ${analysis.melody.length} notes, ${analysis.bpm} bpm heard` : ""}`}
          </pre>
        </>
      )}
    </main>
  );
}
