import type { Beat } from "./beat";
import type { PantrySound } from "./pantry";

/**
 * Everything stays in this browser. Beats are small and live in localStorage;
 * Pantry sounds hold audio, so they go in IndexedDB.
 */
const BEATS_KEY = "kitchen.beats.v1";
const CURRENT_KEY = "kitchen.current.v1";
const DB_NAME = "kitchen";
const STORE = "sounds";

export function loadBeats(): Beat[] {
  try {
    const raw = localStorage.getItem(BEATS_KEY);
    const list = raw ? (JSON.parse(raw) as Beat[]) : [];
    return Array.isArray(list) ? list.filter((b) => b && b.id && b.analysis) : [];
  } catch {
    return [];
  }
}

export function saveBeats(beats: Beat[]): void {
  try {
    localStorage.setItem(BEATS_KEY, JSON.stringify(beats));
  } catch {
    // Storage full or blocked (private mode). The session still works; it just won't persist.
  }
}

export function loadCurrentId(): string | null {
  try {
    return localStorage.getItem(CURRENT_KEY);
  } catch {
    return null;
  }
}

export function saveCurrentId(id: string | null): void {
  try {
    if (id) localStorage.setItem(CURRENT_KEY, id);
    else localStorage.removeItem(CURRENT_KEY);
  } catch {
    // See saveBeats.
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new Error("no indexedDB"));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function loadSounds(): Promise<PantrySound[]> {
  try {
    const all = await tx<PantrySound[]>("readonly", (s) => s.getAll() as IDBRequest<PantrySound[]>);
    return all.sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function putSound(sound: PantrySound): Promise<void> {
  try {
    await tx("readwrite", (s) => s.put(sound));
  } catch {
    // See saveBeats.
  }
}

export async function deleteSound(id: string): Promise<void> {
  try {
    await tx("readwrite", (s) => s.delete(id));
  } catch {
    // See saveBeats.
  }
}
