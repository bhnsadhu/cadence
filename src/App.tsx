import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  addLane,
  assignDrumSound,
  assignMelodySound,
  createBeat,
  forgetSound,
  nameFor,
  record,
  rename,
  setBpm,
  setMuted,
  setStyle,
  songOf,
  toggleStep,
  undo,
  type Beat,
  type History,
} from "./app/beat";
import { makeSound, retrim, type PantrySound } from "./app/pantry";
import { deleteSound, loadBeats, loadCurrentId, loadSounds, putSound, saveBeats, saveCurrentId } from "./app/storage";
import { LivePlayer, renderWav } from "./audio/player";
import { MicError, startRecording, type RecordingSession } from "./audio/recorder";
import { audition, samplesFor } from "./audio/voices";
import { analyze } from "./engine/analyze";
import { EXAMPLE } from "./engine/example";
import { peaks } from "./engine/sound";
import { STYLE_ORDER } from "./engine/styles";
import type { Layer, StyleId } from "./engine/types";
import { Dock, type CaptureMode, type RecState } from "./ui/Dock";
import { Header } from "./ui/Header";
import { Inspector } from "./ui/Inspector";
import { Lanes, type LaneActions } from "./ui/Lanes";
import { Sidebar } from "./ui/Sidebar";

const MAX_SECONDS: Record<CaptureMode, number> = { beat: 8, sound: 2 };
/** A press of R shorter than this is a tap, and the next press stops. Longer is hold to record. */
const HOLD_MS = 350;
const LAYERS: Layer[] = ["drums", "bass", "chords", "melody"];

const MIC_HELP: Record<MicError["reason"], string> = {
  denied: "Kitchen can't use your mic. Allow it in the address bar, or try the example.",
  missing: "No mic found. Plug one in, or try the example.",
  unsupported: "This browser can't record. Try Chrome, Edge, Firefox or Safari, or try the example.",
  other: "The mic didn't start. Try again, or try the example.",
};

interface Recording {
  mode: CaptureMode;
  session: RecordingSession;
  startedAt: number;
  /** Set when re-recording a Pantry sound: the new take replaces it. */
  replaces: PantrySound | null;
  timer: number;
}

function isTyping(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable) return true;
  if (t instanceof HTMLInputElement) return !["range", "checkbox", "radio", "button"].includes(t.type);
  return t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default function App() {
  const playerRef = useRef<LivePlayer | null>(null);
  if (!playerRef.current) playerRef.current = new LivePlayer();
  const player = playerRef.current;

  const [history, setHistory] = useState<History<Beat[]>>(() => ({ past: [], present: loadBeats() }));
  const beats = history.present;
  const [currentId, setCurrentId] = useState<string | null>(() => {
    const id = loadCurrentId();
    return id && beats.some((b) => b.id === id) ? id : (beats[0]?.id ?? null);
  });
  const [sounds, setSounds] = useState<PantrySound[]>([]);
  const [selectedSound, setSelectedSound] = useState<string | null>(null);
  const [mode, setMode] = useState<CaptureMode>("beat");
  const [rec, setRec] = useState<RecState | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(-1);
  const [exporting, setExporting] = useState(false);

  const recording = useRef<Recording | null>(null);
  const rDownAt = useRef<number | null>(null);
  /** Start playback as soon as the next load lands (after a new take or the example). */
  const autoplay = useRef(false);

  const beat = beats.find((b) => b.id === currentId) ?? null;
  const song = useMemo(() => (beat ? songOf(beat) : null), [beat]);
  const samples = useMemo(() => (beat ? samplesFor(beat, sounds) : null), [beat, sounds]);
  const sound = sounds.find((s) => s.id === selectedSound) ?? null;

  // Persist.
  useEffect(() => saveBeats(beats), [beats]);
  useEffect(() => saveCurrentId(currentId), [currentId]);
  useEffect(() => {
    let alive = true;
    void loadSounds().then((s) => {
      if (alive) setSounds([...s].sort((a, b) => a.createdAt - b.createdAt));
    });
    return () => {
      alive = false;
    };
  }, []);

  // Keep the player in step with the beat on screen. Mutes go through setMuted below,
  // so a mute click doesn't rebuild the kit.
  const mutesRef = useRef(beat?.mutes);
  mutesRef.current = beat?.mutes;
  useEffect(() => {
    if (!song || !samples) {
      player.stop();
      setPlaying(false);
      return;
    }
    void player.load(song, song.bpm, samples, mutesRef.current).then(() => {
      if (!autoplay.current) return;
      autoplay.current = false;
      void player.play().then(() => setPlaying(true));
    });
  }, [song, samples, player]);

  useEffect(() => {
    if (!beat) return;
    for (const layer of LAYERS) player.setMuted(layer, beat.mutes[layer]);
  }, [beat, player]);

  useEffect(() => () => player.dispose(), [player]);

  // The board redraws once per 16th; the playhead moves itself every frame.
  useEffect(() => {
    let raf = 0;
    let last = -2;
    const tick = () => {
      const s = player.currentStep();
      if (s !== last) {
        last = s;
        setStep(s);
        setPlaying(player.playing);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [player]);
  const getPosition = useCallback(() => player.position(), [player]);

  /** Replaces the current beat with `next(beat)` and records it for undo. */
  const change = useCallback(
    (next: (b: Beat) => Beat) => {
      setHistory((h) => {
        const list = h.present.map((b) => (b.id === currentId ? next(b) : b));
        return list.some((b, i) => b !== h.present[i]) ? record(h, list) : h;
      });
    },
    [currentId],
  );

  const togglePlay = useCallback(() => {
    if (!song) return;
    player.unlock();
    if (player.playing) {
      player.stop();
      setPlaying(false);
    } else {
      void player.play().then(() => setPlaying(true));
    }
  }, [player, song]);

  const doUndo = useCallback(() => {
    const prev = undo(history);
    if (prev === history) return;
    setHistory(prev);
    if (!currentId || !prev.present.some((b) => b.id === currentId)) {
      setCurrentId(prev.present[prev.present.length - 1]?.id ?? null);
    }
  }, [history, currentId]);

  const doExport = useCallback(async () => {
    if (!beat || !song || !samples || exporting) return;
    setExporting(true);
    try {
      const blob = await renderWav(song, song.bpm, beat.mutes, samples);
      download(blob, `kitchen-${song.style}-${song.bpm}bpm.wav`);
    } catch {
      setError("Couldn't make the WAV. Try again.");
    } finally {
      setExporting(false);
    }
  }, [beat, song, samples, exporting]);

  const chooseStyle = useCallback(
    (s: StyleId) => {
      if (beat) change((b) => setStyle(b, s));
    },
    [beat, change],
  );

  const newBeat = useCallback(() => {
    player.stop();
    setPlaying(false);
    setCurrentId(null);
    setSelectedSound(null);
    setMode("beat");
  }, [player]);

  const addBeat = useCallback((b: Beat) => {
    autoplay.current = true;
    setHistory((h) => record(h, [...h.present, b]));
    setCurrentId(b.id);
    setSelectedSound(null);
  }, []);

  const tryExample = useCallback(() => {
    player.unlock();
    addBeat(createBeat(EXAMPLE, { name: "Example: hum + desk", style: "lofi", index: beats.length, take: null }));
  }, [addBeat, beats.length, player]);

  // ---- recording ----

  const finish = useCallback(
    (keep: boolean) => {
      const r = recording.current;
      if (!r) return;
      recording.current = null;
      window.clearTimeout(r.timer);
      setRec(null);
      if (!keep) {
        r.session.cancel();
        return;
      }
      const take = r.session.stop();
      if (r.mode === "beat") {
        const analysis = analyze(take.samples, take.sampleRate);
        if (analysis.drums.length === 0 && analysis.melody.length === 0) {
          setError("Didn't catch anything. Get closer to the mic and try again.");
          return;
        }
        const now = new Date();
        addBeat(
          createBeat(analysis, {
            name: nameFor(now, beats.map((x) => x.name)),
            style: beat?.style ?? "lofi",
            index: beats.length,
            take: { seconds: take.samples.length / take.sampleRate, peaks: peaks(take.samples, 160) },
            now: now.getTime(),
          }),
        );
        return;
      }
      let peak = 0;
      for (let i = 0; i < take.samples.length; i++) peak = Math.max(peak, Math.abs(take.samples[i]));
      if (peak < 0.01) {
        setError("That was too quiet to keep. Try again a little louder.");
        return;
      }
      const old = r.replaces;
      const fresh = makeSound(
        take.samples,
        take.sampleRate,
        sounds.filter((s) => s.id !== old?.id).map((s) => s.name),
      );
      const kept: PantrySound = old
        ? { ...fresh, id: old.id, name: old.name, createdAt: old.createdAt, useAs: old.useAs, pitch: old.pitch, room: old.room }
        : fresh;
      setSounds((list) => (old ? list.map((s) => (s.id === kept.id ? kept : s)) : [...list, kept]));
      setSelectedSound(kept.id);
      void putSound(kept);
      void audition(kept);
    },
    [addBeat, beat?.style, beats, sounds],
  );

  const finishRef = useRef(finish);
  finishRef.current = finish;

  const startRec = useCallback(
    async (m: CaptureMode, replaces: PantrySound | null = null) => {
      if (recording.current || starting) return;
      player.unlock();
      setError(null);
      player.stop();
      setPlaying(false);
      setMode(m);
      setStarting(true);
      try {
        const session = await startRecording((level) => setRec((r) => (r ? { ...r, level } : r)));
        const timer = window.setTimeout(() => finishRef.current(true), MAX_SECONDS[m] * 1000);
        recording.current = { mode: m, session, startedAt: performance.now(), replaces, timer };
        setRec({ mode: m, level: 0, progress: 0 });
      } catch (e) {
        setError(e instanceof MicError ? MIC_HELP[e.reason] : MIC_HELP.other);
      } finally {
        setStarting(false);
      }
    },
    [player, starting],
  );

  // Progress bar for the take.
  const recording_ = rec !== null;
  useEffect(() => {
    if (!recording_) return;
    let raf = 0;
    const tick = () => {
      const r = recording.current;
      if (r) {
        const progress = Math.min(1, (performance.now() - r.startedAt) / (MAX_SECONDS[r.mode] * 1000));
        setRec((x) => (x ? { ...x, progress } : x));
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [recording_]);

  const toggleRecord = useCallback(() => {
    if (recording.current) finish(true);
    else void startRec(mode);
  }, [finish, mode, startRec]);

  // ---- keyboard ----

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        doUndo();
        return;
      }
      if (mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "r") {
        e.preventDefault();
        if (e.repeat) return;
        if (recording.current) {
          finish(true);
          rDownAt.current = null;
        } else {
          rDownAt.current = performance.now();
          void startRec(mode);
        }
        return;
      }
      if (e.repeat) return;
      if (k === " ") {
        e.preventDefault();
        togglePlay();
      } else if (k === "n") newBeat();
      else if (k === "e") void doExport();
      else if (k === "escape") {
        if (recording.current) finish(false);
        else setSelectedSound(null);
      } else if (/^[1-4]$/.test(k)) chooseStyle(STYLE_ORDER[Number(k) - 1]);
    };
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "r" || rDownAt.current === null) return;
      const held = performance.now() - rDownAt.current;
      rDownAt.current = null;
      if (held >= HOLD_MS && recording.current) finish(true);
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [chooseStyle, doExport, doUndo, finish, mode, newBeat, startRec, togglePlay]);

  // ---- beats and sounds ----

  const deleteBeat = useCallback(
    (id: string) => {
      setHistory((h) => record(h, h.present.filter((b) => b.id !== id)));
      if (id === currentId) {
        const rest = beats.filter((b) => b.id !== id);
        setCurrentId(rest[rest.length - 1]?.id ?? null);
      }
    },
    [beats, currentId],
  );

  const updateSound = useCallback((s: PantrySound) => {
    setSounds((list) => list.map((x) => (x.id === s.id ? s : x)));
    void putSound(s);
  }, []);

  const removeSound = useCallback((s: PantrySound) => {
    setSounds((list) => list.filter((x) => x.id !== s.id));
    setSelectedSound(null);
    setHistory((h) => {
      const list = h.present.map((b) => forgetSound(b, s.id));
      return list.some((b, i) => b !== h.present[i]) ? record(h, list) : h;
    });
    void deleteSound(s.id);
  }, []);

  const placeSound = useCallback(
    (s: PantrySound) => {
      if (!beat) return;
      const use = s.useAs;
      change((b) => (use === "melody" ? assignMelodySound(b, s.id) : assignDrumSound(b, use, s.id)));
    },
    [beat, change],
  );

  const laneActions: LaneActions = useMemo(
    () => ({
      onToggleStep: (kind, s) => {
        if (song) change((b) => toggleStep(b, song, kind, s));
      },
      onMute: (layer) => {
        if (!beat) return;
        const muted = !beat.mutes[layer];
        player.setMuted(layer, muted);
        change((b) => setMuted(b, layer, muted));
      },
      onDrumSound: (kind, id) => change((b) => assignDrumSound(b, kind, id)),
      onMelodySound: (id) => change((b) => assignMelodySound(b, id)),
      onAddLane: (kind) => change((b) => addLane(b, kind)),
      onDropSound: (id) => {
        const s = sounds.find((x) => x.id === id);
        if (s) placeSound(s);
      },
    }),
    [beat, change, placeSound, player, song, sounds],
  );

  return (
    <div className="app">
      <Sidebar
        beats={beats}
        current={beat}
        sounds={sounds}
        selectedSound={selectedSound}
        onNew={newBeat}
        onOpen={(id) => {
          setCurrentId(id);
          setSelectedSound(null);
        }}
        onDelete={deleteBeat}
        onSelectSound={(id) => setSelectedSound((cur) => (cur === id ? null : id))}
        onAddSound={() => void startRec("sound")}
        onStyle={chooseStyle}
      />
      <Header
        beat={beat}
        song={song}
        playing={playing}
        position={step}
        canUndo={history.past.length > 0}
        exporting={exporting}
        onRename={(name) => change((b) => rename(b, name))}
        onBpm={(bpm) => change((b) => setBpm(b, bpm))}
        onPlay={togglePlay}
        onUndo={doUndo}
        onExport={() => void doExport()}
      />
      <main className="main">
        {beat && song ? (
          <div className="board">
            <Lanes beat={beat} song={song} sounds={sounds} position={step} getPosition={getPosition} actions={laneActions} />
          </div>
        ) : (
          <div className="welcome">
            <h1>Cook up a beat</h1>
            <p>Hum a tune, tap your desk, hit a cup. Kitchen turns it into drums, bass and chords you can play with.</p>
            <div className="ways" aria-hidden="true">
              <span>hum</span>
              <span>beatbox</span>
              <span>tap a table</span>
              <span>whistle</span>
            </div>
            <div className="ways">
              <button className="btn pri" onClick={() => void startRec("beat")}>
                Record (R)
              </button>
              <button className="btn" onClick={tryExample}>
                Try the example
              </button>
            </div>
          </div>
        )}
        <Dock
          mode={mode}
          rec={rec}
          starting={starting}
          error={error}
          onMode={(m) => {
            setMode(m);
            setError(null);
          }}
          onRecord={toggleRecord}
        />
      </main>
      <Inspector
        sound={sound}
        beat={beat}
        song={song}
        onChange={updateSound}
        onTrim={(s, start, end) => updateSound(retrim(s, start, end))}
        onAudition={(s, midi) => void audition(s, midi)}
        onUse={placeSound}
        onRerecord={(s) => void startRec("sound", s)}
        onDelete={removeSound}
        onClose={() => setSelectedSound(null)}
      />
    </div>
  );
}
