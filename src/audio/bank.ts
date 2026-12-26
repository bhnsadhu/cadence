import { studio } from "../sound/studio";
import { RATE, type Sound } from "../sound/synth";
import { nameOf, type Asset, type Play } from "./plan";

/**
 * Every sound the beat needs, made once and kept. The same buffers play live and go into the
 * downloaded file, so both sound the same.
 */
export class Bank {
  private ready = new Map<string, AudioBuffer>();
  private coming = new Map<string, Promise<AudioBuffer | null>>();
  private files = new Map<string, Promise<AudioBuffer>>();

  /** Forgets everything made from the user's sounds, because those have changed. */
  forgetMine() {
    for (const k of [...this.ready.keys()]) if (/"make":"(tap|sung|choir|low)"/.test(k)) this.ready.delete(k);
    this.coming.clear();
  }

  get(asset: Asset): AudioBuffer | undefined {
    return this.ready.get(nameOf(asset));
  }

  /** Makes what is missing. Resolves when everything can play. */
  async prepare(plays: Play[]): Promise<void> {
    const missing = new Map<string, Asset>();
    for (const p of plays) if (!this.get(p.asset)) missing.set(nameOf(p.asset), p.asset);
    await Promise.all([...missing].map(([name, asset]) => this.make(name, asset)));
  }

  private make(name: string, asset: Asset): Promise<AudioBuffer | null> {
    const already = this.coming.get(name);
    if (already) return already;
    const job = this.build(asset)
      .then((b) => {
        if (this.coming.get(name) === job) {
          this.coming.delete(name);
          if (b) this.ready.set(name, b);
          this.trim();
        }
        return b;
      })
      .catch(() => {
        this.coming.delete(name);
        return null;
      });
    this.coming.set(name, job);
    return job;
  }

  private async build(a: Asset): Promise<AudioBuffer | null> {
    switch (a.make) {
      case "kit":
        return this.file(`/kits/${a.style}/${a.drum}.wav`);
      case "notes":
        return toBuffer(await studio.ask("notes", a.style, a.part, a.midis, a.seconds));
      case "sung":
        return toBuffer(await studio.ask("sung", a.notes, a.seconds));
      case "choir":
        return toBuffer(await studio.ask("choir", a.midis, a.seconds));
      case "low":
        return toBuffer(await studio.ask("low", a.midi, a.seconds));
      case "tap":
        return toBuffer(await studio.ask("tap", a.sound, a.as));
    }
  }

  /** Dragging a note leaves a trail of sounds nobody will play again. */
  private trim() {
    const most = 600;
    while (this.ready.size > most) this.ready.delete(this.ready.keys().next().value!);
  }

  file(path: string): Promise<AudioBuffer> {
    let f = this.files.get(path);
    if (!f) {
      f = fetch(path)
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`Missing ${path}`))))
        .then(decode);
      f.catch(() => this.files.delete(path));
      this.files.set(path, f);
    }
    return f;
  }

  private rooms = new Map<string, Promise<AudioBuffer>>();
  room(seconds: number, bright: number): Promise<AudioBuffer> {
    const key = `${seconds}:${bright}`;
    let r = this.rooms.get(key);
    if (!r) this.rooms.set(key, (r = studio.ask("room", seconds, bright).then(toBuffer)));
    return r;
  }

  private dusty: Promise<AudioBuffer> | null = null;
  dust(): Promise<AudioBuffer> {
    return (this.dusty ??= studio.ask("dust", 7).then(toBuffer));
  }
}

export function toBuffer(s: Sound): AudioBuffer {
  const same = s.left === s.right;
  const b = new AudioBuffer({ length: s.left.length, sampleRate: RATE, numberOfChannels: same ? 1 : 2 });
  b.copyToChannel(s.left as Float32Array<ArrayBuffer>, 0);
  if (!same) b.copyToChannel(s.right as Float32Array<ArrayBuffer>, 1);
  return b;
}

/** Decodes any audio the browser can read, without needing the speakers. */
export function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  return new OfflineAudioContext(1, 1, RATE).decodeAudioData(data);
}
