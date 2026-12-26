import type { Jobs } from "./jobs";
import type { Answer, Ask } from "./worker";

/** Runs the slow work in a worker and hands back promises. */
class Studio {
  private worker: Worker | null = null;
  private next = 1;
  private waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();

  ask<J extends keyof Jobs>(job: J, ...args: Parameters<Jobs[J]>): Promise<ReturnType<Jobs[J]>> {
    const worker = (this.worker ??= this.start());
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ id, job, args } satisfies Ask);
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      const w = this.waiting.get(data.id);
      this.waiting.delete(data.id);
      if ("error" in data) w?.reject(new Error(data.error));
      else w?.resolve(data.result);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      this.worker = null;
      for (const w of this.waiting.values()) w.reject(new Error("The sound engine stopped."));
      this.waiting.clear();
    };
    return worker;
  }
}

export const studio = new Studio();
