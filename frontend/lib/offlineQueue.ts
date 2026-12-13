import type { Department } from "./api";

/**
 * Complaints recorded where the phone had no connection, kept in the browser's
 * own database (IndexedDB) until they can be sent. They survive a closed tab
 * and a restarted phone. Recordings are kept as raw bytes, not Blobs, which
 * older iPhones can't store.
 */
export interface Kept {
  /** Also sent to the server, which files one complaint however often it arrives. */
  id: string;
  /** Shown until the real number exists, e.g. "SUN-OFF-104". */
  tempId: string;
  recordedAt: number;
  /** The recording, as a WAV file. */
  audio: ArrayBuffer;
  seconds: number;
  /** Already shrunk; a JPEG unless the phone's format couldn't be converted. */
  photo?: ArrayBuffer;
  photoType?: string;
  geo?: { lat: number; lng: number; accuracy: number | null };
  /** "finding" while the phone works out where it is. */
  place: "finding" | "found" | "none";
  phone?: string;
  tries: number;
  /** The server can't use it, so it is not sent again: nothing was heard, or it was refused. */
  failed?: "unheard" | "refused";
  filed?: Filed;
}

/** What the server filed, for the receipt. */
export interface Filed {
  reference: string;
  description: string | null;
  place: string;
  department: Department | null;
  /** Earlier complaints about the same spot that this one joined. */
  others: number;
}

const DB = "sunwai";
const STORE = "kept-offline";

// Private windows on some browsers refuse IndexedDB: then the queue lasts as long as the page.
const memory = new Map<string, Kept>();
let opening: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  opening ??= new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "id" });
      request.onsuccess = () => resolve(request.result);
      request.onerror = request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return opening;
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  const db = await open();
  if (!db) return undefined;
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = work(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error("The phone's storage refused"));
  });
}

/** Oldest first. */
export async function allKept(): Promise<Kept[]> {
  const stored = (await run<Kept[]>("readonly", (store) => store.getAll()).catch(() => undefined)) ?? [];
  const byId = new Map([...stored, ...memory.values()].map((item) => [item.id, item]));
  return [...byId.values()].sort((a, b) => a.recordedAt - b.recordedAt);
}

/** If the phone's storage is full or refuses, the item is still kept while the page is open. */
export async function keep(item: Kept): Promise<void> {
  try {
    if ((await open()) === null) throw new Error("no storage");
    await run("readwrite", (store) => store.put(item));
    memory.delete(item.id);
  } catch {
    memory.set(item.id, item);
  }
}

/** Changes one item, reading it first so a change made meanwhile isn't lost. */
export async function change(id: string, changes: Partial<Kept> | ((item: Kept) => Partial<Kept>)): Promise<void> {
  const item = (await allKept()).find((kept) => kept.id === id);
  if (item) await keep({ ...item, ...(typeof changes === "function" ? changes(item) : changes) });
}

export async function forget(id: string): Promise<void> {
  memory.delete(id);
  await run("readwrite", (store) => store.delete(id)).catch(() => undefined);
}

/** "SUN-OFF-104": plainly not a complaint number, but something to point at until there is one. */
export const tempId = () => `SUN-OFF-${100 + Math.floor(Math.random() * 900)}`;

/** A 16 kHz mono 16-bit WAV: 32,000 bytes a second after its 44-byte header. */
export const secondsOf = (wav: Blob) => Math.max(1, Math.round((wav.size - 44) / 32_000));
