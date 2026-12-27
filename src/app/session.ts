import {
  addSound,
  isExtra,
  lengthOf,
  newBeat,
  placeSound,
  setHum,
  setName,
  setMix,
  setTempo,
  songOf,
  suggestStyle,
  type Beat,
  type SoundId,
} from "../engine/beat";
import { keyName } from "../engine/theory";
import type { Analysis, Heard, StyleId } from "../engine/types";
import { decode } from "../audio/bank";
import { wake } from "../audio/context";
import { Player } from "../audio/player";
import { fillFor, oneNote, plan, type Play } from "../audio/plan";
import { listenForSound, MicError, type Listening, type MicProblem, type Take } from "../audio/recorder";
import { between, pageWidth, stepAtX, stepX, type Layout } from "../score/layout";
import { smooth } from "../score/draw";
import { drawScore, middlePitch, ON_STAGE, rawIn, RawScene, scoreIn, spanOf } from "../score/scenes";
import type { Box, Stage } from "../score/stage";
import { readLink, writeLink, type Parcel } from "../share/link";
import type { Recordings } from "../share/story";
import type { Live } from "../sound/live";
import { studio } from "../sound/studio";
import { capital, guessTap } from "./names";
import { allSaved, forget, pack, save, unpack, type Saved } from "./store";

export type Screen = "start" | "listening" | "snap" | "beat";

export interface Problem {
  title: string;
  help: string;
}

/** What a recording made on top of a beat is for. */
export type Adding = { what: "sound"; row?: SoundId } | { what: "hum" };

export interface State {
  screen: Screen;
  beat: Beat | null;
  /** A beat that came in a link and has not dropped yet. */
  gift: Beat | null;
  /** The beat is made of somebody else's sounds. */
  guest: boolean;
  /** Whose sounds there are to play with. */
  has: ReadonlySet<SoundId>;
  playing: boolean;
  /** The big line of text while something is being recorded. */
  caption: string;
  /** Seconds recorded so far, or null while waiting for the first sound. */
  recorded: number | null;
  problem: Problem | null;
  adding: Adding | null;
  /** A sound that was just added and still needs its name. */
  naming: SoundId | null;
  /** The sheet to share the beat is open. */
  sharing: boolean;
  /** On a small screen: close enough to the score to change it with a finger. */
  closeup: boolean;
  /** The colour of the page, or null for the black stage. */
  field: StyleId | null;
  canUndo: boolean;
  canRedo: boolean;
  saved: Saved[];
}

const PROBLEMS: Record<MicProblem | "silent" | "lost" | "file" | "sound" | "link", Problem> = {
  blocked: { title: "The microphone is blocked.", help: "Allow it for this page in the address bar, then press Record again." },
  missing: { title: "No microphone found.", help: "Plug one in, or open a voice memo instead." },
  unsupported: { title: "This browser can’t record.", help: "Try Chrome, Safari or Firefox, or open a voice memo instead." },
  busy: { title: "The microphone didn’t start.", help: "Another app may be using it. Close that, then press Record again." },
  silent: { title: "That was very quiet.", help: "Get a little closer and try again." },
  lost: { title: "No beat in there yet.", help: "Tap a steady rhythm or hum a few clear notes, a little louder." },
  sound: { title: "The sound didn’t start.", help: "Reload the page and try again." },
  file: { title: "That file won’t open.", help: "Voice memos, MP3, M4A and WAV files work." },
  link: { title: "This link is broken.", help: "Ask for it again, or make a beat of your own." },
};

/** A recording that has become a beat. */
interface Made {
  beat: Beat;
  has: Set<SoundId>;
  rec: Recordings;
}

/** They asked their system for less movement. */
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const LONGEST = 8;
const UNDO = 200;
/** Seconds without a sound before it looks like the microphone is off. */
const PATIENCE = 7;
const NOTHING = "Nothing yet. Try a little louder.";
/** The narrowest steps that can be read. Below that, the score shows two bars at a time. */
const READABLE = 8;
/** The narrowest steps that can be hit, with a finger and with a mouse. */
const TOUCHABLE = { coarse: 21, fine: 11 };
/** How wide a step is after going closer. */
const CLOSE = 28;
/** Seconds it takes to get there. */
const GLIDE = 0.32;
/** How much faster than it was played a recording draws itself when there is nothing to hear. */
const FAST = 1.5;

/**
 * Everything that happens between the first sound and the finished beat. The components only show
 * what is in `state` and call the methods.
 */
export class Session {
  readonly player = new Player();
  /** The link this page was opened with last. */
  private address: { code: string; parcel: Parcel | null } = { code: "", parcel: null };
  state: State = {
    screen: "start",
    beat: null,
    // Known before anything is drawn, so nobody sees the other start page flash by.
    gift: this.readAddress()?.beat ?? null,
    guest: false,
    has: new Set(),
    playing: false,
    caption: "",
    recorded: null,
    problem: null,
    adding: null,
    naming: null,
    sharing: false,
    closeup: false,
    field: null,
    canUndo: false,
    canRedo: false,
    saved: [],
  };

  private listeners = new Set<() => void>();
  private stage: Stage | null = null;
  /** Where the score is drawn, and where a recording is. */
  private area: HTMLElement | null = null;
  private room: HTMLElement | null = null;
  private past: Beat[] = [];
  private future: Beat[] = [];
  private merging: string | null = null;
  /** What the beat was made from. */
  private rec: Recordings | null = null;
  /** The beat that came in the link, being made ready while they read what it is. */
  private parcel: { heard: Heard; making: Promise<Made> } | null = null;
  /** The beat is just as it came in the link, so it isn't one of theirs yet. */
  private borrowed = false;
  private mic: Listening | null = null;
  /** Goes up when the user moves on, so slow work for the previous thing is dropped. */
  private turn = 0;
  /** Silences a recording that is being played back. */
  private hush: (() => void) | null = null;
  private scene = new RawScene(still());
  private revealed = 0;
  private saving = 0;
  private unsaved: { beat: Beat; rec: Recordings } | null = null;
  /** The beat was playing when they started to record, so it goes on if nothing comes of it. */
  private resume = false;
  /** How far a score that is wider than the screen has been scrolled. */
  scroll = 0;
  /** The two bars on the screen when it shows two at a time, and how far it has turned to them. */
  private page = 0;
  private turned = 0;
  private painted = 0;
  /** Where the score is gliding from. */
  private gliding: { from: Layout; scroll: number; begun: number } | null = null;

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  };
  snapshot = () => this.state;

  private set(change: Partial<State>) {
    this.state = { ...this.state, ...change };
    for (const f of this.listeners) f();
    this.stage?.touch();
  }

  /** Called once the page is there to draw on. */
  attach(stage: Stage, area: HTMLElement) {
    this.stage = stage;
    this.area = area;
    window.addEventListener("pagehide", this.flush);
    // Going back and forward, and pasting another link into this tab. "hashchange" stays quiet when more than the hash is different.
    window.addEventListener("popstate", this.arrive);
    void allSaved().then((saved) => this.set({ saved }));
    if (this.state.screen === "start") this.arrive();
    else this.stage.show(this.paintBeat);
  }

  detach() {
    window.removeEventListener("pagehide", this.flush);
    window.removeEventListener("popstate", this.arrive);
    this.flush();
    this.stage = null;
    this.area = null;
  }

  /** The free part of the start and recording screens. */
  readonly roomRef = (el: HTMLElement | null) => {
    this.watch.disconnect();
    if (!el) return;
    this.room = el;
    this.watch.observe(el);
  };
  /** A picture that stands still has to follow when the words above it change their size. */
  private readonly watch = new ResizeObserver(() => this.redraw());

  /** The user moved on. Whatever was going on for the previous thing stops. */
  private next(): number {
    this.hush?.();
    this.hush = null;
    return ++this.turn;
  }

  // ---- the start screen ----

  home() {
    this.leaveLink();
    this.begin(null);
    void this.demo();
  }

  /** Clears the table, for a new beat or for one that came in a link. */
  private begin(gift: Beat | null) {
    this.next();
    this.parcel = null;
    this.mic?.cancel();
    this.mic = null;
    this.player.stop();
    this.flush();
    this.stepBack();
    this.set({ screen: "start", gift, beat: null, playing: false, adding: null, field: null, recorded: null, problem: null, sharing: false });
  }

  /** Shows what happens, without a sound: a recording draws itself, snaps to the beat and becomes one. */
  private async demo() {
    const { turn } = this;
    const example = await loadExample().catch(() => null);
    if (!example || turn !== this.turn || !this.stage) return;
    const { heard, beats } = example;
    const span = spanOf(heard);
    const middle = middlePitch(heard.line);
    const calm = still();
    const drawing = span.seconds / FAST;
    const SNAP = 1.3;
    let begun = -1;
    let round = 0;
    const scene = new RawScene(calm);
    this.stage.show((g, _size, now) => {
      if (turn !== this.turn) return false;
      // Nothing to see on a screen that is all words and buttons.
      if (this.box("raw").height < 90) return false;
      if (begun < 0) begun = now;
      const beat = beats[round % beats.length];
      const song = songOf(beat);
      const stepSeconds = 60 / song.bpm / 4;
      const playing = lengthOf(song) * stepSeconds * (song.bars > 2 ? 0.5 : 1);
      const t = calm ? drawing : now - begun;
      const raw = rawIn(this.box("raw"), span.start, span.seconds, middle);
      if (t < drawing + 0.35 || calm) {
        this.paint(null);
        scene.draw(g, raw, { hits: heard.hits, line: scene.steady(heard.line) }, span.start + Math.min(t, drawing) * FAST, now);
        return !calm;
      }
      const all = scoreIn(this.box("raw"), beat, { labels: 0, edge: this.edge() });
      const snapped = t - drawing - 0.35;
      if (snapped < SNAP) {
        this.paint(null);
        scene.snap(g, raw, all, heard, song, snapped / SNAP, now);
        return true;
      }
      const at = snapped - SNAP;
      if (at < playing) {
        this.paint(beat.style);
        const L = all.step < READABLE ? between(all, scoreIn(this.box("raw"), beat, { labels: 0, edge: this.edge(), fold: "screen" }), smooth(at / GLIDE)) : all;
        drawScore(g, L, beat, { now: at / stepSeconds, revealed: at, hasOwn: true });
        return true;
      }
      begun = now;
      round++;
      this.paint(null);
      return true;
    });
  }

  /** Floods the page with a colour, or takes it back to black. */
  private paint(field: StyleId | null) {
    if (this.state.field !== field) queueMicrotask(() => this.state.field !== field && this.set({ field }));
  }

  // ---- a beat that came in a link ----

  private readAddress(): Parcel | null {
    const code = location.hash.slice(1);
    if (code !== this.address.code) this.address = { code, parcel: readLink(code) };
    return this.address.parcel;
  }

  /** Opens the beat in the address, if there is one. */
  private arrive = () => {
    const code = location.hash.slice(1);
    const parcel = this.readAddress();
    if (!parcel) {
      // Nobody has to come back to a broken link.
      if (code) history.replaceState(null, "", location.pathname);
      this.home();
      if (code) this.set({ problem: PROBLEMS.link });
      return;
    }
    this.begin(parcel.beat);
    this.borrowed = true;
    const { heard } = parcel;
    const making = this.unwrap(parcel);
    making.catch(() => {}); // They find out when they press play.
    this.parcel = { heard, making };

    // How it was played, drawn without a sound.
    const span = spanOf(heard);
    const middle = middlePitch(heard.line);
    const calm = still();
    const all = span.seconds + 0.5;
    const scene = (this.scene = new RawScene(calm));
    let begun = -1;
    this.stage?.show((g, _size, now) => {
      if (begun < 0) begun = now;
      const t = calm ? all : Math.min(all, (now - begun) * 2 * FAST);
      scene.draw(g, rawIn(this.box("raw"), span.start, span.seconds, middle), { hits: heard.hits, line: scene.steady(heard.line) }, span.start + t, now);
      return t < all;
    });
  };

  private async unwrap({ beat, heard, sketches }: Parcel): Promise<Made> {
    const { samples, rate, voice } = await studio.ask("unpack", heard, sketches);
    this.player.bank.forgetMine();
    const has = new Set(Object.keys(sketches.taps) as SoundId[]);
    if (voice) has.add("voice");
    return { beat, has, rec: { take: { samples, rate }, heard, taps: {}, sketches } };
  }

  /** Plays it the way it was made: first the sounds, then what they turned into. */
  async openGift() {
    if (!this.parcel) return;
    const { heard, making } = this.parcel;
    const turn = this.next();
    void wake();
    this.set({ screen: "listening", problem: null });
    try {
      const { rec } = await making;
      if (turn === this.turn) await this.replay(rec.take, heard, making, turn);
    } catch {
      if (turn === this.turn) this.fail("sound");
    }
  }

  /** From here on it is their own. Going back in the browser leads to the one that came in the link. */
  private leaveLink() {
    this.borrowed = false;
    if (location.hash) history.pushState(null, "", location.pathname);
  }

  /** The address of this beat. All of it is in there, so nothing has to be uploaded. */
  async link(): Promise<string> {
    if (this.borrowed) return `${location.origin}/${location.hash}`;
    const { beat } = this.state;
    const { rec } = this;
    if (!beat || !rec) throw new Error("There is no beat to send.");
    return `${location.origin}/#${writeLink(beat, rec, await studio.ask("sketch"))}`;
  }

  // ---- recording ----

  async record(adding: Adding | null = null) {
    if (this.mic) return;
    const turn = this.next();
    void wake();
    this.resume = this.state.playing;
    this.player.stop();
    this.stepBack();
    this.set({
      screen: "listening",
      playing: false,
      problem: null,
      recorded: null,
      naming: null,
      adding,
      field: adding ? this.state.field : null,
      caption: adding ? (adding.what === "hum" ? "Hum a tune." : "Make a sound, or tap a rhythm.") : "Go ahead.",
    });
    let live: Live | null = null;
    let since = Infinity;
    this.scene = new RawScene(still());
    this.stage?.show((g, _size, now) => {
      const box = this.box("raw");
      if (!live) {
        if (this.mic && since === Infinity) since = now;
        if (now - since > PATIENCE && this.state.caption !== NOTHING) this.set({ caption: NOTHING });
        // A dot that breathes with the room shows that the microphone is on.
        const raw = rawIn(box, 0, 3.2, 60);
        g.fillStyle = "#fff";
        g.beginPath();
        g.arc(box.x + raw.line, raw.mid, raw.line * (0.7 + 1.6 * (this.mic?.level() ?? 0)), 0, 7);
        g.fill();
        return true;
      }
      live.update();
      const LEAD = 0.3;
      const shown = live.seconds - LEAD;
      const raw = rawIn(box, LEAD, Math.max(3.2, shown * 1.06 + 0.1), middlePitch(live.line.slice(-200)));
      const view = this.scene.draw(g, raw, { hits: live.hits, line: live.line }, live.seconds, now);
      if (!this.mic) return true;
      g.beginPath();
      g.arc(view.left + shown * view.second, view.dotY, view.dot * (0.16 + 0.3 * live.level), 0, 7);
      g.fill();
      this.count(live);
      return true;
    });

    let mic: Listening;
    try {
      mic = await listenForSound({
        longest: LONGEST,
        onStart: (l) => (live = l),
        onEnd: (take) => {
          this.mic = null;
          if (turn !== this.turn) return;
          if (take) void this.read(take, live);
          else this.fail("silent");
        },
      });
    } catch (e) {
      if (turn === this.turn) this.fail(e instanceof MicError ? e.reason : "busy");
      return;
    }
    if (turn !== this.turn) return mic.cancel();
    this.mic = mic;
  }

  /** The headline counts along: "3 taps and a hum". */
  private count(live: Live) {
    const taps = live.hits.length;
    const hummed = live.line.filter((f) => f.midi !== null).length > 25;
    const parts = [taps ? `${taps} ${taps === 1 ? "tap" : "taps"}` : "", hummed ? "a hum" : ""].filter(Boolean);
    const caption = parts.length ? `${capital(parts.join(" and "))}.` : this.state.caption;
    const recorded = Math.floor(Math.max(0, live.seconds - 0.35) * 10) / 10;
    if (caption !== this.state.caption || recorded !== this.state.recorded) this.set({ caption, recorded });
  }

  finishRecording() {
    if (this.mic) this.mic.stop();
  }

  /** Back to where they were before they pressed Record. */
  cancel() {
    this.mic?.cancel();
    this.mic = null;
    this.next();
    this.goBack();
  }

  private goBack() {
    if (!this.state.beat) return this.arrive();
    this.showBeat();
    if (this.resume) void this.play();
  }

  private fail(why: keyof typeof PROBLEMS) {
    this.mic = null;
    this.goBack();
    this.set({ problem: PROBLEMS[why] });
  }

  dismiss() {
    this.set({ problem: null });
  }

  /** The question what the new sound was is on the screen. */
  asked() {
    this.set({ naming: null });
  }

  // ---- from a recording to a beat ----

  private async read(take: Take, live: Live | null) {
    const { turn } = this;
    const { adding } = this.state;
    this.set({ recorded: null, caption: "One moment." });
    let analysis: Analysis;
    try {
      analysis = await studio.ask("analyze", take.samples, take.rate);
    } catch {
      return turn === this.turn && this.fail("lost");
    }
    if (turn !== this.turn) return;
    if (adding) return this.add(adding, take, analysis);
    if (!analysis.heard) return this.fail(live && live.seconds > 1 ? "lost" : "silent");
    await this.launch(analysis.heard, this.make(take, analysis)).catch(() => turn === this.turn && this.fail("sound"));
  }

  /** Plays the recording back as it was, then turns it into a beat in front of them. */
  async example() {
    const turn = this.next();
    void wake();
    this.set({ screen: "listening", problem: null, field: null, recorded: null, adding: null, caption: "A hum, a knock, a snap." });
    const example = await loadExample().catch(() => null);
    if (turn !== this.turn) return;
    if (!example) return this.fail("sound");
    const { take, analysis, heard } = example;
    await this.replay(take, heard, this.make(take, analysis), turn).catch(() => turn === this.turn && this.fail("sound"));
  }

  async openFile(file: Blob) {
    const turn = this.next();
    void wake();
    this.set({ screen: "listening", problem: null, field: null, recorded: null, adding: null, caption: "One moment." });
    this.stage?.show(null);
    try {
      const sound = await decode(await file.arrayBuffer());
      const take = { samples: trimmed(mono(sound), sound.sampleRate), rate: sound.sampleRate };
      const analysis = await studio.ask("analyze", take.samples, take.rate);
      if (turn !== this.turn) return;
      if (!analysis.heard) return this.fail("lost");
      this.set({ caption: "Your recording." });
      await this.replay(take, analysis.heard, this.make(take, analysis), turn);
    } catch {
      if (turn === this.turn) this.fail("file");
    }
  }

  /** Draws a finished recording while it sounds. Everything the beat needs is made in the meantime. */
  private async replay(take: Take, heard: Heard, making: Promise<Made>, turn: number) {
    const span = spanOf(heard);
    const ctx = await wake();
    if (turn !== this.turn) return;
    const buffer = new AudioBuffer({ length: take.samples.length, sampleRate: take.rate });
    buffer.copyToChannel(take.samples as Float32Array<ArrayBuffer>, 0);
    const loud = take.samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0.01);
    const out = new GainNode(ctx, { gain: 0.8 / loud });
    const source = new AudioBufferSourceNode(ctx, { buffer });
    source.connect(out).connect(ctx.destination);
    const begins = ctx.currentTime + 0.08;
    source.start(begins, span.start, span.seconds + 0.2);
    this.hush = () => {
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
      source.stop(ctx.currentTime + 0.1);
    };
    this.scene = new RawScene(still());
    const middle = middlePitch(heard.line);
    this.stage?.show((g, _size, now) => {
      const t = span.start + Math.max(0, ctx.currentTime - begins);
      this.scene.draw(g, rawIn(this.box("raw"), span.start, span.seconds, middle), { hits: heard.hits, line: this.scene.steady(heard.line) }, t, now);
      return true;
    });
    making.then(({ beat, has }) => this.player.bank.prepare(plan(beat, has))).catch(() => {}); // launch() finds out too
    await new Promise((r) => setTimeout(r, (span.seconds + 0.15) * 1000));
    if (turn === this.turn) await this.launch(heard, making);
  }

  private async make(take: Take, analysis: Analysis): Promise<Made> {
    const heard = analysis.heard!;
    const found = await studio.ask("open", take.samples, take.rate, heard);
    this.player.bank.forgetMine();
    const has = new Set<SoundId>(Object.keys(found.taps) as SoundId[]);
    if (found.voice) has.add("voice");
    const names: Beat["names"] = {};
    for (const [id, bright] of Object.entries(found.taps)) names[id as SoundId] = guessTap(bright!, Object.values(names));
    if (analysis.melody.length > 0) names.voice = "hum";
    return { beat: newBeat(analysis, [...has], suggestStyle(analysis), names), has, rec: { take, heard, taps: {} } };
  }

  /** The snap: the picture straightens while their own tap plays a fill, and the beat drops. */
  private async launch(heard: Heard, making: Promise<Made>) {
    const { turn } = this;
    const span = spanOf(heard);
    const middle = middlePitch(heard.line);
    this.stage?.show((g, _size, now) => {
      this.scene.draw(g, rawIn(this.box("raw"), span.start, span.seconds, middle), { hits: heard.hits, line: this.scene.steady(heard.line) }, 1e9, now);
      return true;
    });
    const { beat, has, rec } = await making;
    if (turn !== this.turn) return;
    const song = songOf(beat);
    this.player.mine = has;
    await this.player.show(beat);
    const fill = fillFor(beat, has);
    await this.player.bank.prepare(fill);
    const ctx = await wake();
    if (turn !== this.turn) return;

    const beats = song.bpm > 108 ? 4 : 2;
    const stepSeconds = 60 / song.bpm / 4;
    const from = ctx.currentTime + 0.12;
    const drop = from + beats * 4 * stepSeconds;
    for (const p of fill) if (p.step >= -beats * 4) this.player.cue(p, drop + p.step * stepSeconds);
    void this.player.start(drop);

    this.hush = null;
    this.rec = rec;
    this.past = [];
    this.future = [];
    this.stepBack();
    if (!rec.sketches) this.leaveLink();
    this.set({ screen: "snap", beat, has, guest: rec.sketches !== undefined, recorded: null, caption: song.melody.length ? `${song.bpm} bpm in ${keyName(song.key)}.` : `${song.bpm} bpm.` });
    this.stage?.show((g, _size, now) => {
      const p = (ctx.currentTime - (ctx.outputLatency || 0) - from) / (drop - from);
      if (p >= 1) {
        this.showBeat(true);
        return true;
      }
      this.scene.snap(g, rawIn(this.box("raw"), span.start, span.seconds, middle), this.whole(), heard, song, Math.max(0, p), now, ON_STAGE);
      return true;
    });
  }

  private showBeat(fresh = false) {
    const { beat } = this.state;
    if (!beat) return this.home();
    this.revealed = performance.now() / 1000;
    if (!fresh) this.revealed -= 10;
    // The recording snapped to the whole score. If that is too small to read, go on to the first two bars.
    if (fresh) this.gliding = { from: this.whole(), scroll: 0, begun: this.revealed };
    this.stage?.show(this.paintBeat);
    this.set({ screen: "beat", gift: null, field: beat.style, adding: null, playing: this.player.playing, recorded: null, canUndo: this.past.length > 0, canRedo: this.future.length > 0 });
    this.keep();
  }

  private paintBeat = (g: Parameters<typeof drawScore>[0], _size: unknown, now: number): boolean => {
    const { beat, has } = this.state;
    if (!beat) return false;
    const since = now - this.revealed;
    const position = this.player.position();
    let L = this.layout();
    let { scroll } = this;
    if (L.far) {
      const song = songOf(beat);
      if (position !== null) this.page = L.fold === undefined ? 0 : Math.floor((position % lengthOf(song)) / 32);
      this.page = Math.min(this.page, Math.ceil(song.bars / 2) - 1);
      this.turned += (this.page - this.turned) * (1 - Math.exp(-Math.min(0.1, now - this.painted) / 0.07));
      if (Math.abs(this.page - this.turned) < 0.002 || still()) this.turned = this.page;
      scroll = L.fold === undefined ? 0 : this.turned * pageWidth(L);
    }
    this.painted = now;
    const k = this.gliding ? smooth((now - this.gliding.begun) / GLIDE) : 1;
    if (this.gliding && k < 1 && !still()) {
      L = between(this.gliding.from, L, k);
      scroll = this.gliding.scroll + (scroll - this.gliding.scroll) * k;
    } else this.gliding = null;
    g.save();
    if (L.far && L.fold) {
      // A line that began two bars ago comes in from the left. It stops short of the names of the rows.
      g.beginPath();
      g.rect(L.left - L.dot, 0, innerWidth, innerHeight);
      g.clip();
    }
    g.translate(-scroll, 0);
    drawScore(g, L, beat, { now: position, revealed: since < 1.2 && !still() ? since : undefined, hasOwn: has.size > 0 });
    this.overlay?.(g, L);
    g.restore();
    return this.player.playing || since < 1.2 || this.gliding !== null || this.turned !== this.page;
  };

  /** Draws what the pointer and the keyboard are on. Set by the editor. */
  overlay: ((g: Parameters<typeof drawScore>[0], L: Layout) => void) | null = null;

  /** The score as it is on the screen right now. */
  layout(): Layout {
    const L = this.whole();
    if (L.step >= (matchMedia("(pointer: coarse)").matches ? TOUCHABLE.coarse : TOUCHABLE.fine)) return L;
    if (this.state.closeup) return this.lay({ leastStep: CLOSE });
    return { ...(L.step < READABLE ? this.lay({ fold: "screen" }) : L), far: true };
  }

  /** All of the score, as wide as the screen. */
  private whole(): Layout {
    return this.lay({});
  }

  private lay(o: { leastStep?: number; fold?: "screen" }): Layout {
    return scoreIn(this.box("score"), this.state.beat!, { labels: this.labels(), edge: this.edge(), ...o });
  }

  /** Goes closer to the place under a finger, where every step is big enough to hit. */
  goCloser(x: number) {
    const from = this.layout();
    if (!from.far) return;
    const scroll = from.fold === undefined ? 0 : this.turned * pageWidth(from);
    const step = stepAtX(from, x + scroll) ?? 0;
    this.stand(true);
    const to = this.layout();
    this.scroll = Math.max(0, Math.min(to.width - innerWidth, stepX(to, step) - x));
    this.gliding = { from, scroll, begun: performance.now() / 1000 };
    this.set({});
  }

  /** Back to where the whole score can be seen. */
  goBackOut() {
    const from = this.layout();
    this.stand(false);
    const step = stepAtX(from, this.scroll + innerWidth / 2) ?? 0;
    this.page = this.turned = Math.floor(step / 32);
    this.gliding = { from, scroll: this.scroll, begun: performance.now() / 1000 };
    this.scroll = 0;
    this.set({});
  }

  /** The page makes room for the score while they are close to it. */
  private stand(closeup: boolean) {
    document.documentElement.classList.toggle("closeup", closeup);
    this.state = { ...this.state, closeup };
  }

  /** The next beat starts from a distance, at its beginning. */
  private stepBack() {
    this.stand(false);
    this.scroll = this.page = this.turned = 0;
    this.gliding = null;
  }

  private labels(): number {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--labels")) || 0;
  }

  private edge(): number {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--edge")) || 24;
  }

  private box(which: "raw" | "score"): Box {
    const r = (which === "raw" ? this.room : this.area)?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, width: r.width, height: r.height } : { x: 0, y: 0, width: 1, height: 1 };
  }

  // ---- adding to a beat ----

  private async add(adding: Adding, take: Take, analysis: Analysis) {
    const { beat } = this.state;
    if (!beat || !analysis.heard) return this.fail("silent");
    let naming: SoundId | null = null;
    if (adding.what === "hum") {
      const next = setHum(beat, analysis);
      if (next === beat) return this.fail("lost");
      const sings = await studio.ask("setVoice", take.samples, take.rate, analysis.heard);
      this.player.bank.forgetMine();
      const has = new Set(this.state.has);
      if (sings) has.add("voice");
      else has.delete("voice");
      this.player.mine = has;
      this.set({ has });
      if (this.rec) this.rec = { ...this.rec, voice: { take, heard: analysis.heard } };
      this.change(setMix(next.names.voice ? next : setName(next, "voice", "hum"), "melody", { source: sings ? "both" : "kit", on: true }));
    } else {
      const best = await studio.ask("best", take.samples, take.rate, analysis.heard);
      if (!best) return this.fail("lost");
      let next: Beat;
      let id = adding.row;
      const name = guessTap(best.brightness, Object.entries(beat.names).flatMap(([k, n]) => (k === id ? [] : [n])));
      if (id) next = setMix(setName(beat, id, name), id as "kick", { source: isExtra(id) ? "mine" : "both", on: true });
      else {
        const added = addSound(beat, placeSound(beat, analysis), name);
        id = added.kind;
        next = added.beat;
      }
      await studio.ask("setTap", id, best.samples.slice());
      this.player.bank.forgetMine();
      const has = new Set(this.state.has).add(id);
      this.player.mine = has;
      if (this.rec) this.rec = { ...this.rec, taps: { ...this.rec.taps, [id]: best.samples } };
      this.set({ has });
      this.change(next);
      naming = id;
    }
    this.showBeat();
    this.set({ naming });
    await this.play();
  }

  // ---- editing ----

  /** Takes over a new version of the beat. Changes with the same `merge` are undone together. */
  change(next: Beat | ((b: Beat) => Beat), merge: string | null = null, quiet = false) {
    const { beat } = this.state;
    if (!beat) return;
    const to = typeof next === "function" ? next(beat) : next;
    // Picking what is already picked is no change, so there is nothing to undo.
    if (to === beat || JSON.stringify(to) === JSON.stringify(beat)) return;
    this.leaveLink();
    if (merge === null || merge !== this.merging) {
      this.past.push(beat);
      if (this.past.length > UNDO) this.past.shift();
    }
    this.merging = merge;
    this.future = [];
    this.become(to, quiet);
  }

  /** The gesture is over. The next change is a new one. */
  settle() {
    this.merging = null;
  }

  undo() {
    const to = this.past.pop();
    if (!to || !this.state.beat) return;
    this.future.push(this.state.beat);
    this.merging = null;
    this.become(to);
  }

  redo() {
    const to = this.future.pop();
    if (!to || !this.state.beat) return;
    this.past.push(this.state.beat);
    this.merging = null;
    this.become(to);
  }

  private become(beat: Beat, quiet = false) {
    const old = this.state.beat;
    if (old && old.style !== beat.style) this.revealed = performance.now() / 1000;
    this.set({ beat, field: this.state.screen === "beat" ? beat.style : this.state.field, canUndo: this.past.length > 0, canRedo: this.future.length > 0 });
    if (!quiet) void this.player.show(beat);
    this.keep();
  }

  /** The speed follows the slider at once. The notes are made to fit when it rests. */
  tempo(bpm: number, merge: string | null = null) {
    if (!this.state.beat) return;
    this.change((b) => setTempo(b, bpm), merge, true);
    this.player.setTempo(songOf(this.state.beat).bpm);
    window.clearTimeout(this.resting);
    this.resting = window.setTimeout(() => this.state.beat && void this.player.show(this.state.beat), 180);
  }
  private resting = 0;

  async play() {
    const { beat } = this.state;
    if (!beat || this.player.playing) return;
    await wake();
    await this.player.show(beat);
    await this.player.start();
    this.set({ playing: true });
  }

  pause() {
    this.player.stop();
    this.set({ playing: false });
  }

  toggle() {
    if (this.state.playing) this.pause();
    else void this.play();
  }

  /** Lets them hear the hit or note they just touched, unless the beat is playing anyway. */
  preview(match: (p: Play) => boolean) {
    if (this.player.playing || !this.state.beat) return;
    void this.player.show(this.state.beat).then(() => {
      for (const p of this.player.current().filter(match)) void this.player.try(p);
    });
  }

  /** The same for a note on its way to another pitch. */
  previewNote(voice: "melody" | "bass", midi: number) {
    if (this.player.playing || !this.state.beat) return;
    void this.player.try(oneNote(this.state.beat, this.player.mine, voice, midi));
  }

  redraw() {
    this.stage?.touch();
  }

  // ---- sharing ----

  share() {
    if (!this.state.beat || !this.rec) return;
    this.pause();
    this.set({ sharing: true });
  }

  closeShare() {
    this.set({ sharing: false });
  }

  // ---- saving ----

  /** Saves this version in a moment, unless a newer one comes first. */
  private keep() {
    const { beat } = this.state;
    const { rec } = this;
    if (!beat || !rec || this.borrowed) return;
    if (this.unsaved && this.unsaved.beat.id !== beat.id) this.flush();
    window.clearTimeout(this.saving);
    this.unsaved = { beat, rec };
    this.saving = window.setTimeout(this.flush, 700);
  }

  /** Saves now what was waiting. */
  private flush = () => {
    window.clearTimeout(this.saving);
    const { unsaved } = this;
    this.unsaved = null;
    if (!unsaved) return;
    const { take, heard, taps, voice, sketches } = unsaved.rec;
    void save({
      id: unsaved.beat.id,
      touched: Date.now(),
      beat: unsaved.beat,
      heard,
      take: pack(take.samples),
      rate: take.rate,
      taps,
      ...(voice ? { voice: { take: pack(voice.take.samples), rate: voice.take.rate, heard: voice.heard } } : null),
      ...(sketches ? { sketches } : null),
    })
      .then(allSaved)
      .then((saved) => this.set({ saved }));
  };

  async reopen(saved: Saved) {
    const turn = this.next();
    void wake();
    const { heard, taps, sketches } = saved;
    const take = { samples: unpack(saved.take), rate: saved.rate };
    const found = sketches ? { ...sketches, ...(await studio.ask("unpack", heard, sketches)) } : await studio.ask("open", take.samples, take.rate, heard);
    for (const [id, tap] of Object.entries(taps)) await studio.ask("setTap", id as SoundId, tap!.slice());
    const voice = saved.voice && { take: { samples: unpack(saved.voice.take), rate: saved.voice.rate }, heard: saved.voice.heard };
    const sings = voice ? await studio.ask("setVoice", voice.take.samples, voice.take.rate, voice.heard) : found.voice;
    if (turn !== this.turn) return;
    this.player.bank.forgetMine();
    const has = new Set<SoundId>([...Object.keys(found.taps), ...Object.keys(taps), ...(sings ? ["voice"] : [])] as SoundId[]);
    this.player.mine = has;
    this.rec = { take, heard, taps, voice, sketches };
    this.past = [];
    this.future = [];
    this.stepBack();
    this.set({ beat: saved.beat, has, guest: sketches !== undefined, problem: null });
    this.showBeat(true);
    await this.play();
  }

  async remove(id: string) {
    await forget(id);
    this.set({ saved: await allSaved() });
  }

  /** The recording behind the current beat, for the clip. */
  source(): Recordings | null {
    return this.rec;
  }
}

function mono(b: AudioBuffer): Float32Array {
  const out = b.getChannelData(0).slice();
  for (let c = 1; c < b.numberOfChannels; c++) b.getChannelData(c).forEach((v, i) => (out[i] += v));
  return b.numberOfChannels > 1 ? out.map((v) => v / b.numberOfChannels) : out;
}

/** Cuts a file down to its first ten seconds of sound. */
function trimmed(x: Float32Array, rate: number): Float32Array {
  const loud = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const first = Math.max(0, x.findIndex((v) => Math.abs(v) > loud * 0.12));
  const from = Math.max(0, first - Math.round(0.3 * rate));
  return x.slice(from, from + Math.round(10 * rate));
}

interface Example {
  take: Take;
  analysis: Analysis;
  heard: Heard;
  beats: Beat[];
}

let example: Promise<Example> | null = null;
/** A real recording to try it with: someone humming, knocking on wood and snapping their fingers. */
function loadExample(): Promise<Example> {
  example ??= (async () => {
    const file = await fetch("/example/take.m4a");
    if (!file.ok) throw new Error("The example is missing.");
    const sound = await decode(await file.arrayBuffer());
    const take = { samples: mono(sound), rate: sound.sampleRate };
    const analysis = await studio.ask("analyze", take.samples, take.rate);
    const first = newBeat(analysis, ["kick", "snare", "voice"], "lofi", {});
    const beats = (["lofi", "trap", "boombap", "house"] as const).map((style) => ({ ...first, style }));
    return { take, analysis, heard: analysis.heard!, beats };
  })();
  example.catch(() => (example = null));
  return example;
}

export const session = new Session();
