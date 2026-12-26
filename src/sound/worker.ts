import { JOBS } from "./jobs";

export interface Ask {
  id: number;
  job: keyof typeof JOBS;
  args: unknown[];
}
export type Answer = { id: number; result: unknown } | { id: number; error: string };

self.onmessage = ({ data }: MessageEvent<Ask>) => {
  try {
    const run = JOBS[data.job] as (...args: unknown[]) => unknown;
    const result = run(...data.args);
    self.postMessage({ id: data.id, result } satisfies Answer, { transfer: buffersIn(result) });
  } catch (e) {
    self.postMessage({ id: data.id, error: e instanceof Error ? e.message : String(e) } satisfies Answer);
  }
};

/** The sample arrays in a result, so they are handed over instead of copied. */
function buffersIn(value: unknown, found = new Set<ArrayBuffer>()): ArrayBuffer[] {
  if (value instanceof Float32Array) found.add(value.buffer as ArrayBuffer);
  else if (value && typeof value === "object") for (const v of Object.values(value)) if (v && typeof v === "object") buffersIn(v, found);
  return [...found];
}
