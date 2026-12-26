import type { Beat } from "../engine/beat";
import type { Bank } from "../audio/bank";
import { wake } from "../audio/context";
import type { Mine } from "../audio/plan";
import { drawClip, film, HEIGHT, WIDTH, type Film } from "./clip";
import { makeClip, soundtrack } from "./encode";
import { tellStory, type Recordings } from "./story";

export interface PreviewState {
  playing: boolean;
  /** Length of the clip in seconds. */
  seconds: number;
  /** How much of the file is made, 0 to 1. */
  part: number;
  file: Blob | null;
  /** The browser can't make the file. The preview still plays. */
  failed: boolean;
}

/** Plays the clip on a canvas while the file to post is being made. */
export class Preview {
  state: PreviewState;
  private film: Film;
  private g: CanvasRenderingContext2D;
  private sound: AudioBuffer | null = null;
  private source: AudioBufferSourceNode | null = null;
  private ctx: AudioContext | null = null;
  /** The clock of the clip: at audio time `begins` it was at 0. */
  private begins = 0;
  private at = 0;
  private frame = 0;
  private stopped = new AbortController();
  private resize: ResizeObserver;

  constructor(
    private canvas: HTMLCanvasElement,
    beat: Beat,
    has: Mine,
    recordings: Recordings,
    private bank: Bank,
    private onChange: (s: PreviewState) => void,
  ) {
    this.g = canvas.getContext("2d", { alpha: false })!;
    this.film = film(this.g, tellStory(beat, has, recordings));
    this.state = { playing: false, seconds: this.film.story.seconds, part: 0, file: null, failed: false };
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(canvas);
  }

  private set(change: Partial<PreviewState>) {
    if (this.stopped.signal.aborted) return;
    this.state = { ...this.state, ...change };
    this.onChange(this.state);
  }

  /** Makes the sound, and starts to play. */
  async open(play: boolean): Promise<void> {
    this.onChange(this.state);
    this.ctx = await wake();
    this.sound = await soundtrack(this.film.story, this.bank);
    if (play && !this.stopped.signal.aborted) this.play();
  }

  /** Makes the file, once the sound is there. */
  async make(): Promise<void> {
    const { signal } = this.stopped;
    if (!this.sound || signal.aborted) return;
    let shown = 0;
    try {
      const file = await makeClip(this.film, this.sound, {
        signal,
        onProgress: (part) => {
          if (part - shown < 0.01 && part < 1) return;
          shown = part;
          this.set({ part });
        },
      });
      this.set({ part: 1, file });
    } catch {
      this.set({ failed: true });
    }
  }

  play() {
    if (!this.sound || !this.ctx || this.source) return;
    const { ctx } = this;
    this.source = new AudioBufferSourceNode(ctx, { buffer: this.sound, loop: true });
    this.source.connect(ctx.destination);
    const start = ctx.currentTime + 0.05;
    this.begins = start - this.at;
    this.source.start(start, this.at);
    this.set({ playing: true });
    const tick = () => {
      this.frame = requestAnimationFrame(tick);
      const heard = ctx.currentTime - (ctx.outputLatency || 0) - this.begins;
      this.at = Math.max(0, heard) % this.state.seconds;
      this.draw();
    };
    tick();
  }

  pause() {
    cancelAnimationFrame(this.frame);
    this.source?.stop();
    this.source?.disconnect();
    this.source = null;
    this.set({ playing: false });
  }

  toggle() {
    if (this.source) this.pause();
    else this.play();
  }

  close() {
    this.pause();
    this.stopped.abort();
    this.resize.disconnect();
  }

  private draw() {
    const { canvas, g } = this;
    const width = Math.round(canvas.clientWidth * Math.min(3, devicePixelRatio || 1));
    if (!width) return;
    const height = Math.round((width * HEIGHT) / WIDTH);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    g.setTransform(width / WIDTH, 0, 0, width / WIDTH, 0, 0);
    drawClip(g, this.film, this.at);
  }
}
