import { trackPitch } from "../engine/pitch";
import type { Heard } from "../engine/types";

/**
 * Follows a recording while it is still being made, so the line and the dots can be drawn as they
 * happen. It is quick and a little rough. The real analysis runs when the recording is done.
 */
export class Live {
  readonly line: Heard["line"] = [];
  readonly hits: { time: number; velocity: number }[] = [];
  /** Loudness right now, 0..1. */
  level = 0;

  private tail = new Float32Array(0);
  private count = 0;
  private firm = 0;
  private loudest = 0.004;

  private hop: number;
  private low = 0;
  private low2 = 0;
  private filled = 0;
  private high = 0;
  private all = 0;
  private past: { high: number; all: number }[] = [];

  constructor(
    readonly rate: number,
    /** Level of the room when nobody makes a sound. */
    private room: number,
  ) {
    this.hop = Math.round(rate * 0.005);
  }

  get seconds(): number {
    return this.count / this.rate;
  }

  add(chunk: Float32Array) {
    const keep = Math.round(this.rate * 0.36);
    const joined = new Float32Array(Math.min(keep, this.tail.length + chunk.length));
    const old = joined.length - chunk.length;
    if (old > 0) joined.set(this.tail.subarray(this.tail.length - old));
    joined.set(chunk.subarray(Math.max(0, chunk.length - joined.length)), Math.max(0, old));
    this.tail = joined;

    // A tap is a sudden burst above the range of a voice.
    const a = 1 - Math.exp((-2 * Math.PI * 1800) / this.rate);
    for (const v of chunk) {
      this.low += (v - this.low) * a;
      const once = v - this.low;
      this.low2 += (once - this.low2) * a;
      this.high += (once - this.low2) ** 2;
      this.all += v * v;
      this.count++;
      if (++this.filled === this.hop) this.step();
    }
  }

  private step() {
    const now = { high: Math.sqrt(this.high / this.hop), all: Math.sqrt(this.all / this.hop) };
    this.filled = this.high = this.all = 0;
    this.level += (Math.min(1, now.all * 5) - this.level) * 0.25;
    this.loudest = Math.max(this.loudest, now.all);
    const before = this.past.slice(0, -1);
    const usual = before.reduce((s, p) => s + p.high, 0) / Math.max(1, before.length) + this.room * 0.25;
    const time = this.seconds - 0.004;
    const last = this.hits.at(-1);
    if (last && time - last.time < 0.02) last.velocity = Math.max(last.velocity, this.strength(now.all));
    const sudden = now.high > usual * 3.2 && now.high > this.loudest * 0.035 && now.all > this.room * 3;
    if (before.length > 4 && sudden && (!last || time - last.time > 0.1)) this.hits.push({ time, velocity: this.strength(now.all) });
    this.past.push(now);
    if (this.past.length > 10) this.past.shift();
  }

  private strength(level: number): number {
    return Math.min(1, 0.35 + 0.65 * Math.sqrt(level / this.loudest));
  }

  /** Brings the pitch line up to date. Call once per picture. */
  update() {
    if (this.tail.length < this.rate * 0.07) return;
    const from = this.seconds - this.tail.length / this.rate;
    const gate = Math.max(this.room * 2.2, this.loudest * 0.05, 0.0012);
    const frames = trackPitch(this.tail, this.rate, gate);
    for (const f of frames) {
      const i = Math.round((from + f.t) * 100);
      // The newest frames may still change their mind. Older ones stay as they are.
      if (i < this.firm) continue;
      while (this.line.length < i) this.line.push({ midi: null, level: 0 });
      this.line[i] = { midi: f.midi, level: f.level };
    }
    this.firm = Math.max(this.firm, this.line.length - 7);
  }
}
