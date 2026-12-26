import type { Pen } from "./draw";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Draws one picture. Return true to be called again for the next one. */
export type Painter = (g: Pen, size: { width: number; height: number }, seconds: number) => boolean | void;

/** The one canvas behind everything. Scenes take turns on it, so nothing flickers in between. */
export class Stage {
  private g: CanvasRenderingContext2D;
  private frame = 0;
  private painter: Painter | null = null;
  private size = { width: 0, height: 0 };
  private watch: ResizeObserver;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext("2d")!;
    this.watch = new ResizeObserver(() => this.paint(performance.now()));
    this.watch.observe(canvas);
  }

  show(painter: Painter | null) {
    this.painter = painter;
    this.touch();
  }

  /** Something changed: draw again with the next frame. */
  touch = () => {
    this.frame ||= requestAnimationFrame(this.paint);
  };

  close() {
    cancelAnimationFrame(this.frame);
    this.watch.disconnect();
  }

  private paint = (time: number) => {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { canvas, g } = this;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
    }
    this.size = { width, height };
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, height);
    g.globalAlpha = 1;
    if (this.painter?.(g, this.size, time / 1000)) this.touch();
  };
}
