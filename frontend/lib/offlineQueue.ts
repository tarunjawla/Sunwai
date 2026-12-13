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
  /** When the phone was last asked where it is. */
  findingSince?: number;
  phone?: string;
  /** How often the server answered that it couldn't file this one, and when it last did. */
  tries: number;
  triedAt?: number;
  /** The phone's storage refused it, so it lasts only while this page is open. Worked out on reading, never stored. */
  onlyHere?: boolean;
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
  const here = [...memory.values()].map((item) => ({ ...item, onlyHere: true }));
  const byId = new Map([...stored, ...here].map((item) => [item.id, item]));
  return [...byId.values()].sort((a, b) => a.recordedAt - b.recordedAt);
}

/**
 * If the phone's storage is full or refuses, the item is still kept while the page
 * is open, and allKept() marks it `onlyHere` so the caller is told not to close it.
 */
export async function keep(kept: Kept): Promise<void> {
  const item = { ...kept };
  delete item.onlyHere;
  try {
    if ((await open()) === null) throw new Error("no storage");
    await run("readwrite", (store) => store.put(item));
    memory.delete(item.id);
  } catch {
    memory.set(item.id, item);
  }
}

// One change at a time. A typed number and the phone's location arriving together
// would otherwise both read the item, and the second to write would undo the first.
let changing: Promise<void> = Promise.resolve();

/** Changes one item, reading it first so a change made meanwhile isn't lost. */
export function change(id: string, changes: Partial<Kept> | ((item: Kept) => Partial<Kept>)): Promise<void> {
  changing = changing.catch(() => undefined).then(async () => {
    const item = (await allKept()).find((kept) => kept.id === id);
    if (item) await keep({ ...item, ...(typeof changes === "function" ? changes(item) : changes) });
  });
  return changing;
}

export async function forget(id: string): Promise<void> {
  memory.delete(id);
  await run("readwrite", (store) => store.delete(id)).catch(() => undefined);
}

/** "SUN-OFF-104": plainly not a complaint number, but something to point at until there is one. */
export const tempId = () => `SUN-OFF-${100 + Math.floor(Math.random() * 900)}`;

/** A 16 kHz mono 16-bit WAV: 32,000 bytes a second after its 44-byte header. */
export const secondsOf = (wav: Blob) => Math.max(1, Math.round((wav.size - 44) / 32_000));
