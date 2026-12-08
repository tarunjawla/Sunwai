"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, type TurnResponse } from "@/lib/api";
import { useLiveTranscription } from "@/lib/useLiveTranscription";

interface Bubble {
  role: "user" | "assistant";
  text: string;
}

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

// A 50 ms silent WAV, played once from a tap to unlock audio on iPhone.
const SILENCE = (() => {
  const samples = 400; // 50 ms at 8 kHz, 8-bit mono
  const bytes = [..."RIFF"].map((c) => c.charCodeAt(0));
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const wav = [
    ...bytes, ...u32(36 + samples), ...ascii("WAVEfmt "), ...u32(16), ...u16(1), ...u16(1),
    ...u32(8000), ...u32(8000), ...u16(1), ...u16(8), ...ascii("data"), ...u32(samples),
    ...new Array(samples).fill(128),
  ];
  let binary = "";
  for (const b of wav) binary += String.fromCharCode(b);
  return `data:audio/wav;base64,${typeof btoa === "function" ? btoa(binary) : ""}`;
})();

export default function TalkPage() {
  const mic = useLiveTranscription("hi-IN", { onSilence: () => void actions.current.finish() });
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [last, setLast] = useState<TurnResponse | null>(null);
  const [thinking, setThinking] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string | null>(null);
  const conversationId = useRef<string | undefined>(undefined);
  // One audio element for every clip. iPhone Safari only lets a page play sound
  // that starts from a tap, so the element is "unlocked" on the first tap and
  // reused afterwards; a new Audio() per clip, created after the AI replies, is
  // silently blocked there.
  const player = useRef<HTMLAudioElement | null>(null);
  const queue = useRef<string[]>([]);
  // Set when a reply arrives that expects an answer: once it has been spoken,
  // the mic turns on by itself so the user doesn't have to tap.
  const listenAfterReply = useRef(false);

  function getPlayer() {
    if (!player.current) {
      const el = new Audio();
      el.onended = playNext;
      player.current = el;
    }
    return player.current;
  }

  function playNext() {
    const src = queue.current.shift();
    if (!src) {
      if (listenAfterReply.current) {
        listenAfterReply.current = false;
        void actions.current.listen();
      }
      return;
    }
    const el = getPlayer();
    el.src = src;
    void el.play().catch(() => {});
  }

  /** Call at the start of every tap handler, before any await. */
  function unlockAudio() {
    const el = getPlayer();
    if (el.dataset.unlocked) return;
    el.dataset.unlocked = "1";
    el.src = SILENCE;
    void el.play().catch(() => {});
  }

  function stopAudio() {
    queue.current = [];
    listenAfterReply.current = false;
    const el = player.current;
    if (el && el.src !== SILENCE) el.pause();
  }

  /** Queues clips; they start now, or after the clip that is playing. */
  function enqueue(srcs: string[]) {
    queue.current.push(...srcs);
    const el = getPlayer();
    if (el.paused || el.ended) playNext();
  }

  // Short "one second…" clips played while Claude thinks, so there's no dead air.
  const fillers = useRef<{ clips: string[]; mimeType: string } | null>(null);
  useEffect(() => {
    api.fillers().then((f) => (fillers.current = f)).catch(() => {});
  }, []);

  function playFiller() {
    stopAudio();
    const f = fillers.current;
    if (!f?.clips.length) return;
    const clip = f.clips[Math.floor(Math.random() * f.clips.length)];
    enqueue([`data:${f.mimeType};base64,${clip}`]);
  }

  /** Plays per-sentence clips back to back, after any filler still playing. */
  function playClips(clips: string[], mimeType: string) {
    enqueue(clips.map((clip) => `data:${mimeType};base64,${clip}`));
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean) return;
    playFiller();
    setBubbles((b) => [...b, { role: "user", text: clean }]);
    setThinking(true);
    setError(null);
    try {
      const res = await api.turn(clean, conversationId.current);
      conversationId.current = res.conversationId;
      setLast(res);
      setBubbles((b) => [...b, { role: "assistant", text: res.reply }]);
      listenAfterReply.current =
        res.audio.length > 0 && (res.stage === "collecting" || res.stage === "confirming");
      playClips(res.audio, res.audioMimeType);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setThinking(false);
    }
  }

  /** Stop listening and send what was heard: on a tap, or after a pause. */
  async function finish() {
    const text = await mic.stop();
    await send(text);
  }

  // The audio player's and silence detector's callbacks are created once, so
  // they reach the latest functions through this ref.
  const actions = useRef({ finish, listen: mic.start });
  useEffect(() => {
    actions.current = { finish, listen: mic.start };
  });

  async function onMicClick() {
    unlockAudio();
    if (mic.state === "listening") {
      await finish();
    } else if (mic.state === "idle") {
      stopAudio(); // let the user interrupt the assistant
      await mic.start();
    }
  }

  function reset() {
    stopAudio();
    mic.cancel();
    conversationId.current = undefined;
    setBubbles([]);
    setLast(null);
    setError(null);
  }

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

      {(error || mic.error) && <p className="text-center text-red-600">{error ?? mic.error}</p>}

      <div className="flex flex-col items-center gap-3 pb-4">
        <button
          onClick={onMicClick}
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
            unlockAudio();
            mic.cancel(); // typing replaces whatever the mic was hearing
            void send(typed);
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
        {last && (
          <p className="text-xs text-neutral-400">
            LLM {last.timings.llmMs} ms · voice {last.timings.ttsMs} ms
          </p>
        )}
      </div>
    </main>
  );
}
