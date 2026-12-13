import type { DepartmentKey } from "./departments";
import type { Kept } from "./offlineQueue";

export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** ws://… or wss://… form of the API URL, for the live transcription socket. */
export const WS_URL = API_URL.replace(/^http/, "ws") + "/ws/stt";

export type Stage = "collecting" | "confirming" | "confirmed" | "cancelled";

/** Who usually handles a complaint, under its local name. */
export interface Department {
  key: DepartmentKey;
  hi: string;
  en: string;
}

/** Where a conversation stands. */
export interface Answer {
  conversationId: string;
  stage: Stage;
  fields: Record<string, string | null>;
  replyLanguage: string;
  /** `others`: earlier complaints about the same spot that this one joined. */
  ticket: { id: string; reference: string; others?: number } | null;
  /** Null until everything needed to tell is known. */
  department: Department | null;
  /** The answer to "what happened to my complaint?". */
  lookup?: Lookup | null;
  /** The caller asked the app to take the phone's location, or to open the map. */
  action?: "gps" | "map" | null;
}

/** A complaint found by its number or phone, with only what is safe to show anyone. */
export interface Lookup {
  reference: string;
  status: TicketStatus;
  department: Department;
  filedAt: string;
  count: number;
  /** An official added a photo of the fix. */
  proof: boolean;
}

/** Where the caller's phone was, if they shared it. */
export interface Geo {
  lat: number;
  lng: number;
  accuracy: number | null;
  source?: "gps" | "map";
  address?: PlaceAddress | null;
}

/** What the map knows about a point. */
export interface PlaceAddress {
  road: string | null;
  area: string | null;
  ward: string | null;
  city: string | null;
  postcode: string | null;
}

/** What the AI saw in the caller's photo. */
export interface PhotoCheck {
  matches: "yes" | "no" | "unclear";
  shows: string;
  hazards: string[];
  danger: boolean;
  note_hi: string;
  note_en: string;
}

export interface Speech {
  /** Base64 audio clips, one per sentence, to play in order. */
  audio: string[];
  audioMimeType: string;
}

export interface TurnResponse extends Answer, Speech {
  reply: string;
  /** The reply's later sentences, to voice while the first one plays. */
  laterSentences?: string[];
  timings: { llmMs: number; ttsMs: number };
}

/** What the server made of a recording that was kept offline. */
export interface FiledOffline {
  ticket: { id: string; reference: string; others: number };
  /** The caller's words, as speech recognition wrote them. */
  heard: string;
  fields: { description: string | null; location: string | null; city: string | null; phone: string | null };
  department: Department;
}

export type TicketStatus = "open" | "in_progress" | "resolved" | "rejected";

/** Something that happened after filing. "message" is an SMS or WhatsApp to the citizen. */
export interface TicketEvent {
  id: string;
  kind: "status" | "message" | "department" | "proof" | "citizen";
  status: TicketStatus;
  channel: string | null;
  ok: boolean | null;
  detail: string | null;
  createdAt: string;
}

export interface Notification {
  channel: string;
  ok: boolean;
  detail?: string;
}

export interface Ticket {
  id: string;
  reference: string;
  fields: Record<string, string | null>;
  department: Department;
  phone: string | null;
  language: string | null;
  status: TicketStatus;
  createdAt: string;
  /** Set when the caller added a photo. */
  photoUrl: string | null;
  events: TicketEvent[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

// Kept for this browser tab only, so a shared computer doesn't stay signed in.
const PASSCODE_KEY = "dashboard-passcode";
export const savePasscode = (passcode: string) => sessionStorage.setItem(PASSCODE_KEY, passcode);
const passcodeHeader = () => ({ "X-Dashboard-Passcode": sessionStorage.getItem(PASSCODE_KEY) ?? "" });

const NO_CONNECTION = "इंटरनेट नहीं चल रहा। आपकी बात सुरक्षित है। · No connection. What you said is saved";
const TOO_SLOW = "जवाब आने में देर हो रही है। · This is taking too long";
const SERVER_DOWN = "सेवा अभी बंद है, थोड़ी देर में फिर कोशिश करें। · The service is down, try again in a moment";

interface Options extends RequestInit {
  timeoutMs?: number;
  /** Try again after a dropped connection. Only for requests that are safe to send twice. */
  repeatable?: boolean;
}

const RETRY_PAUSES_MS = [700, 2000];

async function request<T>(path: string, { timeoutMs = 15_000, repeatable, ...init }: Options = {}): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await once<T>(path, init, timeoutMs);
    } catch (err) {
      const dropped = err instanceof ApiError && (err.status === 0 || err.status === 502 || err.status === 504);
      if (!dropped || !repeatable || !navigator.onLine || tries === RETRY_PAUSES_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSES_MS[tries]));
    }
  }
}

/** Every failure is an ApiError with a message people can read. Status 0 means no answer arrived. */
async function once<T>(path: string, init: RequestInit, timeoutMs: number): Promise<T> {
  const json = typeof init.body === "string" ? { "Content-Type": "application/json" } : undefined;
  let res: Response;
  try {
    res = await fetch(`${API_URL}/api${path}`, {
      ...init,
      headers: { ...json, ...init.headers },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return (await res.json()) as T;
  } catch (err) {
    if ((err as Error).name === "TimeoutError") throw new ApiError(TOO_SLOW, 408);
    throw new ApiError(NO_CONNECTION, 0);
  }
  if (res.status >= 500 && res.status !== 503) throw new ApiError(SERVER_DOWN, res.status);
  const body = await res.json().catch(() => ({}));
  throw new ApiError(body.message ?? `Request failed (${res.status})`, res.status);
}

export const api = {
  /** Safe to send twice: the server answers a repeated turnId with the same answer. */
  turn: (text: string, turnId: string, conversationId?: string, heardAgain?: string) =>
    request<TurnResponse>("/assistant/turn", {
      method: "POST",
      body: JSON.stringify({ text, turnId, conversationId, heardAgain, firstVoiceOnly: true }),
      timeoutMs: 25_000,
      repeatable: true,
    }),
  resume: (conversationId: string) =>
    request<Answer & { turns: { role: "user" | "assistant"; text: string }[] }>(
      `/assistant/conversations/${conversationId}`,
      { repeatable: true },
    ),
  /** For when live transcription isn't available: the whole recording at once. */
  /** `transcribe` mode gives a second, independent reading, used to double-check phone numbers. */
  transcribe: (recording: Blob, mode: "codemix" | "transcribe" = "codemix", timeoutMs = 35_000, lang = "auto") => {
    const body = new FormData();
    body.append("file", recording, "speech.wav");
    body.append("mode", mode);
    // The language of the conversation, when there is one; otherwise the server detects it.
    if (lang !== "auto") body.append("lang", lang);
    return request<{ transcript: string }>("/speech/transcribe", {
      method: "POST",
      body,
      timeoutMs,
      repeatable: true,
    });
  },
  /** Can the server be reached right now? Asked before sending a saved recording into a dead connection. */
  reachable: () =>
    request<{ ok: boolean }>("/health", { timeoutMs: 5_000 }).then(
      () => true,
      // Any answer at all means there is a connection, even if part of the server is down.
      (err) => err instanceof ApiError && err.status !== 0 && err.status !== 408,
    ),
  /** A complaint recorded with no connection. Safe to send twice: the server files one complaint per id. */
  fileOffline: (kept: Kept) => {
    const body = new FormData();
    body.append("file", new Blob([kept.audio], { type: "audio/wav" }), "offline.wav");
    if (kept.photo) body.append("photo", new Blob([kept.photo], { type: kept.photoType ?? "image/jpeg" }), "photo.jpg");
    body.append("id", kept.id);
    body.append("recordedAt", new Date(kept.recordedAt).toISOString());
    if (kept.phone) body.append("phone", kept.phone);
    if (kept.geo) {
      body.append("lat", String(kept.geo.lat));
      body.append("lng", String(kept.geo.lng));
      if (kept.geo.accuracy !== null) body.append("accuracy", String(kept.geo.accuracy));
    }
    return request<FiledOffline>("/assistant/offline", { method: "POST", body, timeoutMs: 60_000 });
  },
  tickets: () => request<Ticket[]>("/tickets", { headers: passcodeHeader() }),
  updateStatus: (id: string, status: TicketStatus, notify: boolean) =>
    request<{ ticket: Ticket; notification: Notification | null }>(`/tickets/${id}/status`, {
      method: "PATCH",
      headers: passcodeHeader(),
      body: JSON.stringify({ status, notify }),
      timeoutMs: 40_000, // waits for the SMS service
    }),
  addPhoto: (conversationId: string, photo: Blob) => {
    const body = new FormData();
    body.append("file", photo, "photo.jpg");
    return request<{ ok: true; check: PhotoCheck | null }>(`/assistant/conversations/${conversationId}/photo`, { method: "POST", body, timeoutMs: 45_000 });
  },
  addLocation: (conversationId: string, geo: Geo) =>
    request<{ ok: true; address: PlaceAddress | null; filled: { pincode?: string; city?: string } }>(`/assistant/conversations/${conversationId}/location`, {
      method: "POST",
      body: JSON.stringify(geo),
      repeatable: true,
    }),
  speak: (text: string, languageCode: string) =>
    request<{ audioBase64: string; mimeType: string }>("/speech/speak", {
      method: "POST",
      body: JSON.stringify({ text, languageCode }),
      repeatable: true,
      timeoutMs: 10_000,
    }),
  findPlace: (q: string) => request<{ place: { lat: number; lng: number } | null }>(`/assistant/places?q=${encodeURIComponent(q)}`, { repeatable: true, timeoutMs: 10_000 }),
  /** Anyone with the complaint number may see the photo of its fix. */
  proofUrl: (reference: string) => `${API_URL}/api/assistant/proof/${reference}`,
  addProof: (id: string, photo: Blob) => {
    const body = new FormData();
    body.append("file", photo, "fixed.jpg");
    return request<{ ok: true }>(`/tickets/${id}/proof`, { method: "POST", body, headers: passcodeHeader(), timeoutMs: 45_000 });
  },
  /** Photos need the passcode, so they are fetched rather than linked. */
  ticketPhoto: async (path: string) => {
    const res = await fetch(`${API_URL}/api${path}`, { headers: passcodeHeader() });
    if (!res.ok) throw new ApiError("Could not load the photo", res.status);
    return res.blob();
  },
  changeDepartment: (id: string, department: DepartmentKey) =>
    request<{ department: Department }>(`/tickets/${id}/department`, {
      method: "PATCH",
      headers: passcodeHeader(),
      body: JSON.stringify({ department }),
    }),
  resendMessage: (id: string) =>
    request<{ ticket: Ticket; notification: Notification | null }>(`/tickets/${id}/message`, {
      method: "POST",
      headers: passcodeHeader(),
      timeoutMs: 40_000,
    }),
};
