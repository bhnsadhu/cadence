import { lengthOf, songOf, type Beat } from "../engine/beat";
import type { StyleId } from "../engine/types";
import { audio, wake } from "./context";
import { Bank } from "./bank";
import { DESKS, Mixer } from "./mixer";
import { nameOf, plan, swung, unswung, type Mine, type Play } from "./plan";

/** How far ahead sounds are handed to the audio clock. Hidden tabs only wake once a second. */
const AHEAD = 0.14;
const AHEAD_HIDDEN = 1.6;

interface Sounding {
  id: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
  ends: number;
}

/** Plays a beat in a loop, and keeps playing while it is being changed. */
export class Player {
  readonly bank = new Bank();
  /** Whose sounds exist. Set when a recording is opened. */
  mine: Mine = new Set();

  private beat: Beat | null = null;
  private plays: Play[] = [];
  private mixer: Mixer | null = null;
  private timer = 0;
  private sounding = new Set<Sounding>();
  private stopDust: (() => void) | null = null;

  /** At audio time `time`, the beat is `step` played steps in. Everything is counted from here. */
  private anchor = { time: 0, step: 0 };
  private stepSeconds = 0.18;
  private swing = 0;
  private total = 32;
  /** Everything before this step has been handed over. */
  private done = 0;
  private replan = 0;

  constructor() {
    document.addEventListener("visibilitychange", () => this.playing && this.hand());
  }

  get playing(): boolean {
    return this.timer !== 0;
  }

  /** Makes every sound the beat needs. */
  async prepare(beat: Beat): Promise<void> {
    await Promise.all([this.bank.prepare(plan(beat, this.mine)), this.mixerFor(beat.style)]);
  }

  /**
   * Takes over a new version of the beat. If it is playing, notes that are gone stop, notes that
   * are new join in, and the loop runs on.
   */
  async show(beat: Beat): Promise<void> {
    const ticket = ++this.replan;
    const plays = plan(beat, this.mine);
    await this.bank.prepare(plays);
    const mixer = await this.mixerFor(beat.style);
    if (ticket !== this.replan) return; // a newer version came in meanwhile
    const song = songOf(beat);
    const oldTotal = this.total;
    const position = this.playing ? this.played(this.ctx.currentTime) : 0;

    if (mixer !== this.mixer) {
      this.mixer?.close();
      this.sounding.clear();
      this.stopDust?.();
      this.stopDust = null;
      mixer.out.connect(this.ctx.destination);
      this.mixer = mixer;
    }
    this.beat = beat;
    this.plays = plays;
    this.swing = song.swing;
    this.total = lengthOf(song);
    this.stepSeconds = 60 / song.bpm / 4;
    mixer.setTempo(this.stepSeconds, this.total);
    if (!this.playing) return;

    // The same place in the music, even when a style counts twice as many steps.
    const step = position * (this.total / oldTotal);
    this.anchor = { time: this.ctx.currentTime, step };
    this.done = unswung(step, this.swing);
    this.join();
    this.hand();
    void this.settleDust();
  }

  /** Moves the tempo at once. The notes are remade to fit a moment later. */
  setTempo(bpm: number) {
    const now = this.ctx.currentTime;
    if (this.playing) this.anchor = { time: now, step: this.played(now) };
    this.stepSeconds = 60 / bpm / 4;
    this.mixer?.setTempo(this.stepSeconds, this.total);
  }

  /** Starts from the top. `at` is a time on the audio clock, for starting exactly on a beat. */
  async start(at?: number): Promise<void> {
    if (!this.beat) return;
    await wake();
    if (this.playing) this.halt();
    if (!this.mixer) await this.show(this.beat);
    const time = Math.max(at ?? 0, this.ctx.currentTime + 0.06);
    this.anchor = { time, step: 0 };
    this.done = 0;
    this.timer = window.setInterval(() => this.hand(), 30);
    this.hand();
    void this.settleDust(time);
  }

  /** The record noise runs along with the styles that have it, and never with only the user's sounds. */
  private async settleDust(from = 0): Promise<void> {
    if (!this.playing || !this.mixer?.dusty || this.beat?.justMine) {
      this.stopDust?.();
      this.stopDust = null;
      return;
    }
    if (this.stopDust) return;
    const { mixer } = this;
    const dust = await this.bank.dust();
    if (this.playing && this.mixer === mixer && !this.stopDust) this.stopDust = mixer.dust(dust, Math.max(from, this.ctx.currentTime));
  }

  stop() {
    this.halt();
  }

  /** Steps since the beat started, as heard this moment. Null when stopped or not there yet. */
  position(): number | null {
    if (!this.playing) return null;
    const late = this.ctx.outputLatency || this.ctx.baseLatency || 0;
    const step = this.played(this.ctx.currentTime - late);
    return step < 0 ? null : unswung(step, this.swing);
  }

  /** Lets the user hear one sound right away, such as the hit they just placed. */
  async try(play: Play | undefined): Promise<void> {
    if (!play || !this.beat) return;
    await wake();
    if (!this.mixer) await this.show(this.beat);
    await this.bank.prepare([play]);
    this.sound(play, this.ctx.currentTime + 0.005, 0, "try");
  }

  /** Plays a sound at an exact time, outside the loop. */
  cue(play: Play, time: number, gain = 1) {
    if (this.mixer) this.sound({ ...play, gain: play.gain * gain }, time, 0, "cue");
  }

  current(): readonly Play[] {
    return this.plays;
  }

  private get ctx(): AudioContext {
    return audio();
  }

  private played(time: number): number {
    return this.anchor.step + (time - this.anchor.time) / this.stepSeconds;
  }

  private timeOf(step: number): number {
    return this.anchor.time + (swung(step, this.swing) - this.anchor.step) * this.stepSeconds;
  }

  /** Hands the next stretch of the loop to the audio clock. */
  private hand() {
    const ahead = document.hidden ? AHEAD_HIDDEN : AHEAD;
    const until = unswung(Math.max(0, this.played(this.ctx.currentTime + ahead)), this.swing);
    if (this.plays.length === 0) {
      this.done = Math.max(this.done, until);
      return;
    }
    for (let round = Math.floor(this.done / this.total); round * this.total < until; round++) {
      for (const p of this.plays) {
        const step = round * this.total + p.step;
        if (step < this.done - 1e-9 || step >= until) continue;
        const time = this.timeOf(step);
        this.sound(p, time, 0, idOf(p, step));
        if (p.row === "kick") this.mixer?.duck(time);
      }
    }
    this.done = Math.max(this.done, until);
    for (const s of this.sounding) if (s.ends < this.ctx.currentTime) this.sounding.delete(s);
  }

  /** After a change: lets go of long notes that are gone, and joins new ones halfway through. */
  private join() {
    const now = this.ctx.currentTime;
    const round = Math.floor(this.done / this.total) * this.total;
    const wanted = new Map<string, { play: Play; step: number }>();
    for (const play of this.plays) {
      if (play.seconds <= 0) continue;
      for (const step of [round + play.step, round - this.total + play.step]) {
        const start = this.timeOf(step);
        if (step >= 0 && start < now && start + play.seconds > now + 0.08) wanted.set(idOf(play, step), { play, step });
      }
    }
    for (const s of this.sounding) {
      if (s.id === "cue" || s.id === "try") continue;
      if (wanted.delete(s.id)) continue;
      s.gain.gain.setTargetAtTime(0, now, 0.015);
      s.source.stop(now + 0.12);
      this.sounding.delete(s);
    }
    for (const [id, { play, step }] of wanted) this.sound(play, now, now - this.timeOf(step), id);
  }

  private sound(p: Play, time: number, offset: number, id: string) {
    const buffer = this.bank.get(p.asset);
    if (!buffer || !this.mixer) return;
    const { source, gain } = this.mixer.strike(buffer, p, time, offset);
    const one: Sounding = { id, source, gain, ends: time + buffer.duration / p.rate - offset };
    // Short hits always ring out. Only what lasts is worth stopping.
    if (p.seconds > 0) this.sounding.add(one);
    source.onended = () => {
      this.sounding.delete(one);
      gain.disconnect();
    };
  }

  private halt() {
    window.clearInterval(this.timer);
    this.timer = 0;
    const now = this.ctx.currentTime;
    for (const s of this.sounding) {
      s.gain.gain.cancelScheduledValues(now);
      s.gain.gain.setTargetAtTime(0, now, 0.02);
      s.source.stop(now + 0.15);
    }
    this.sounding.clear();
    this.stopDust?.();
    this.stopDust = null;
    // Hits already handed over but not yet heard would still sound. Leaving the desk cuts them off.
    this.mixer?.close(0.03);
    this.mixer = null;
  }

  private async mixerFor(style: StyleId): Promise<Mixer> {
    if (this.mixer?.style === style) return this.mixer;
    return new Mixer(this.ctx, style, await this.bank.room(...roomOf(style)));
  }
}

const idOf = (p: Play, step: number) => `${step}:${p.row}:${p.mine}:${nameOf(p.asset)}`;
const roomOf = (style: StyleId) => DESKS[style].room;
