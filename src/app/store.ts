import type { Beat, SoundId } from "../engine/beat";
import type { Heard } from "../engine/types";
import type { Sketches } from "../sound/sketch";

/** Everything needed to open a beat again exactly as it was. Kept in this browser and nowhere else. */
export interface Saved {
  id: string;
  /** When it was last touched. */
  touched: number;
  beat: Beat;
  heard: Heard;
  /** The recording, as 16-bit samples. */
  take: Int16Array;
  rate: number;
  /** Sounds that were added or replaced later. */
  taps: Partial<Record<SoundId, Float32Array>>;
  /** A later hum that took over as the voice. */
  voice?: { take: Int16Array; rate: number; heard: Heard };
  /** The beat came in a link. This is what its recording was made from. */
  sketches?: Sketches;
}

const DB = "cadence";
const BEATS = "beats";
/** A recording is most of a megabyte, so old beats make room for new ones. */
const MOST = 40;

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(BEATS, { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  }).catch((e) => {
    opening = null;
    throw e;
  }));
}

async function run<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const r = work(db.transaction(BEATS, mode).objectStore(BEATS));
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

/** Saved beats, the latest first. Empty when the browser won't store anything, as in private windows. */
export async function allSaved(): Promise<Saved[]> {
  try {
    return (await run<Saved[]>("readonly", (s) => s.getAll())).sort((a, b) => b.touched - a.touched);
  } catch {
    return [];
  }
}

export async function save(beat: Saved): Promise<boolean> {
  try {
    await run("readwrite", (s) => s.put(beat));
    const all = await allSaved();
    for (const old of all.slice(MOST)) await forget(old.id);
    return true;
  } catch {
    return false;
  }
}

export async function forget(id: string): Promise<void> {
  try {
    await run("readwrite", (s) => s.delete(id));
  } catch {
    // Nothing was stored, so there is nothing to remove.
  }
}

export const pack = (x: Float32Array): Int16Array => Int16Array.from(x, (v) => Math.max(-32768, Math.min(32767, Math.round(v * 32767))));
export const unpack = (x: Int16Array): Float32Array => Float32Array.from(x, (v) => v / 32767);
