export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

/** ws://… or wss://… form of the API URL, for the live transcription socket. */
export const WS_URL = API_URL.replace(/^http/, "ws") + "/ws/stt";

export type Stage = "collecting" | "confirming" | "confirmed" | "cancelled";

export interface TurnResponse {
  conversationId: string;
  stage: Stage;
  fields: Record<string, string | null>;
  reply: string;
  replyLanguage: string;
  /** Base64 audio clips, one per sentence, to play in order. */
  audio: string[];
  audioMimeType: string;
  ticket: { id: string; reference: string } | null;
  timings: { llmMs: number; ttsMs: number };
}

export type TicketStatus = "open" | "in_progress" | "resolved" | "rejected";

export interface Ticket {
  id: string;
  reference: string;
  fields: Record<string, string | null>;
  phone: string | null;
  language: string | null;
  status: TicketStatus;
  createdAt: string;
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

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(body.message ?? `Request failed (${res.status})`, res.status);
  }
  return res.json() as Promise<T>;
}

export const api = {
  turn: (text: string, conversationId?: string) =>
    request<TurnResponse>("/assistant/turn", {
      method: "POST",
      body: JSON.stringify({ text, conversationId }),
    }),
  fillers: () => request<{ clips: string[]; mimeType: string }>("/speech/fillers"),
  tickets: () => request<Ticket[]>("/tickets", { headers: passcodeHeader() }),
  updateStatus: (id: string, status: TicketStatus, notify: boolean) =>
    request<{ ticket: Ticket; notification: { channel: string; ok: boolean; detail?: string } | null }>(
      `/tickets/${id}/status`,
      { method: "PATCH", headers: passcodeHeader(), body: JSON.stringify({ status, notify }) },
    ),
};
