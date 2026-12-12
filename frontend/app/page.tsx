"use client";

import { useState } from "react";
import Link from "next/link";
import { useConversation } from "@/lib/useConversation";

// Labels for the details card. Keep in sync with backend/src/assistant/domain.ts.
const FIELD_LABELS: Record<string, string> = {
  category: "समस्या / Issue",
  description: "विवरण / Details",
  location: "जगह / Location",
  city: "शहर / City",
  urgency: "Urgency",
  name: "नाम / Name",
  phone: "फ़ोन / Phone",
};

export default function TalkPage() {
  const { bubbles, last, thinking, mic, error, canRetry, onMicTap, retry, sendTyped, reset } = useConversation();
  const [typed, setTyped] = useState("");

  const listening = mic.state === "listening";
  const busy = mic.state === "connecting" || mic.state === "finishing" || thinking;
  const ring = listening ? Math.min(1, mic.level * 8) : 0;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col gap-4 px-4 py-6">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Sunwai</h1>
          <p className="text-sm text-neutral-500">बोलकर शिकायत दर्ज करें · File a complaint by voice</p>
        </div>
        <Link href="/dashboard" className="text-sm text-indigo-600 underline">
          Dashboard
        </Link>
      </header>

      {last?.ticket && (
        <div className="rounded-xl border border-green-300 bg-green-50 p-4 text-green-900">
          <p className="text-sm">शिकायत दर्ज हो गई · Complaint registered</p>
          <p className="text-3xl font-bold tracking-wider">{last.ticket.reference}</p>
        </div>
      )}

      <section className="flex flex-1 flex-col gap-2 overflow-y-auto">
        {bubbles.length === 0 && (
          <p className="mt-8 text-center text-neutral-500">
            बटन दबाएँ और अपनी समस्या बताइए।
            <br />
            Tap the button and describe the problem.
          </p>
        )}
        {bubbles.map((b, i) => (
          <div
            key={i}
            className={`max-w-[85%] rounded-2xl px-4 py-2 text-lg ${
              b.role === "user" ? "self-end bg-indigo-600 text-white" : "self-start bg-neutral-100 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100"
            }`}
          >
            {b.text}
          </div>
        ))}
        {(listening || mic.state === "finishing") && mic.partial && (
          <div className="max-w-[85%] self-end rounded-2xl border-2 border-dashed border-indigo-300 px-4 py-2 text-lg text-neutral-600">
            {mic.partial}
          </div>
        )}
        {thinking && <div className="self-start px-2 text-neutral-500">…</div>}
      </section>

      {last && Object.values(last.fields).some(Boolean) && (
        <section className="rounded-xl border border-neutral-200 p-3 text-sm dark:border-neutral-700">
          {Object.entries(FIELD_LABELS).map(([key, label]) => (
            <div key={key} className="flex gap-2 py-0.5">
              <span className={last.fields[key] ? "text-green-600" : "text-neutral-400"}>
                {last.fields[key] ? "✓" : "○"}
              </span>
              <span className="w-32 shrink-0 text-neutral-500">{label}</span>
              <span>{last.fields[key] ?? "—"}</span>
            </div>
          ))}
        </section>
      )}

      {error && (
        <div role="alert" className="text-center text-red-600">
          <p>{error}</p>
          {canRetry && (
            <button onClick={retry} className="mt-2 rounded-lg border border-red-600 px-4 py-2 font-medium">
              फिर भेजें · Try again
            </button>
          )}
        </div>
      )}

      <div className="flex flex-col items-center gap-3 pb-4">
        <button
          onClick={() => void onMicTap()}
          disabled={busy}
          aria-label={listening ? "Stop and send" : "Start speaking"}
          className={`h-28 w-28 rounded-full text-5xl text-white shadow-lg transition disabled:opacity-60 ${
            listening ? "bg-red-600" : "bg-indigo-600"
          }`}
          style={{ boxShadow: listening ? `0 0 0 ${8 + ring * 24}px rgba(220,38,38,0.25)` : undefined }}
        >
          {listening ? "■" : "🎤"}
        </button>
        <p className="text-sm text-neutral-500">
          {listening ? "सुन रही हूँ… रुकने पर अपने-आप भेज दूँगी · Listening, sends when you pause" : busy ? "…" : "दबाकर बोलें · Tap to speak"}
        </p>

        <form
          className="flex w-full gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            sendTyped(typed);
            setTyped("");
          }}
        >
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            placeholder="या यहाँ लिखें · or type here"
            className="flex-1 rounded-lg border border-neutral-300 px-3 py-2 dark:border-neutral-700 dark:bg-neutral-900"
          />
          <button className="rounded-lg bg-neutral-800 px-4 text-white" disabled={thinking}>
            Send
          </button>
        </form>
        {bubbles.length > 0 && (
          <button onClick={reset} className="text-sm text-neutral-500 underline">
            New complaint
          </button>
        )}
      </div>
    </main>
  );
}
