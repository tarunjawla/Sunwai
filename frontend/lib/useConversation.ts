"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Answer } from "./api";
import { useLiveTranscription } from "./useLiveTranscription";
import { usePlayer } from "./usePlayer";

export interface Bubble {
  role: "user" | "assistant";
  text: string;
}

/** What the user said, with an id so the server can tell a repeat from a new turn. */
interface Turn {
  text: string;
  turnId: string;
}

// Kept for this browser tab only, so a refresh carries on but a new visitor starts afresh.
const saved = {
  conversation: "conversation-id",
  unanswered: "unanswered-turn",
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The whole conversation: listens, sends what was said, plays the reply and
 * listens again. When something fails, nothing said is lost: `retry` picks up
 * from the step that failed, and runs by itself when the internet comes back.
 */
export function useConversation() {
  const mic = useLiveTranscription("hi-IN", { onSilence: () => void actions.current.finish() });
  const player = usePlayer();
  const [bubbles, setBubbles] = useState<Bubble[]>([]);
  const [last, setLast] = useState<Answer | null>(null);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const conversationId = useRef<string | undefined>(undefined);
  const unanswered = useRef<Turn | null>(null);
  const [failed, setFailed] = useState(false);
  const visit = useRef(0); // goes up with every "New complaint"

  // Short "one second…" clips played while the AI thinks, so there's no dead air.
  const fillers = useRef<{ clips: string[]; mimeType: string } | null>(null);
  useEffect(() => {
    api.fillers().then((f) => (fillers.current = f)).catch(() => {});
  }, []);

  function playFiller() {
    player.stop();
    const f = fillers.current;
    if (f?.clips.length) player.play([f.clips[Math.floor(Math.random() * f.clips.length)]], f.mimeType);
  }

  function setUnanswered(turn: Turn | null) {
    unanswered.current = turn;
    if (turn) sessionStorage.setItem(saved.unanswered, JSON.stringify(turn));
    else sessionStorage.removeItem(saved.unanswered);
  }

  async function ask(turn: Turn) {
    setUnanswered(turn);
    playFiller();
    setThinking(true);
    setFailed(false);
    setError(null);
    try {
      const res = await api.turn(turn.text, turn.turnId, conversationId.current);
      if (unanswered.current !== turn) return; // "New complaint" was pressed meanwhile
      setUnanswered(null);
      conversationId.current = res.conversationId;
      sessionStorage.setItem(saved.conversation, res.conversationId);
      setLast(res);
      setBubbles((b) => [...b, { role: "assistant", text: res.reply }]);
      // Once a question has been spoken, the mic turns on by itself.
      const expectsAnswer = res.stage === "collecting" || res.stage === "confirming";
      player.play(res.audio, res.audioMimeType, expectsAnswer ? () => void actions.current.listen() : undefined);
    } catch (err) {
      if (unanswered.current !== turn) return;
      // Sending a refused turn again can't help; a dropped connection can.
      const refused = err instanceof ApiError && [400, 404].includes(err.status);
      if (refused) setUnanswered(null);
      setFailed(!refused);
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setThinking(false);
    }
  }

  async function send(text: string) {
    const clean = text.trim();
    if (!clean) return;
    setBubbles((b) => [...b, { role: "user", text: clean }]);
    // Something said earlier that got no answer goes along with it.
    const earlier = unanswered.current?.text;
    await ask({ text: earlier ? `${earlier} ${clean}` : clean, turnId: newId() });
  }

  /** Stop listening and send what was heard: on a tap, or after a pause. */
  async function finish() {
    const during = visit.current;
    const text = await mic.stop();
    if (during === visit.current) await send(text);
  }

  /** Carries on from the step that failed, with what the user already said. */
  async function retry() {
    if (thinking) return;
    if (unanswered.current) await ask(unanswered.current);
    else if (mic.unsent) await send(await mic.resend());
  }

  function reset() {
    visit.current++;
    player.stop();
    mic.cancel();
    conversationId.current = undefined;
    setUnanswered(null);
    sessionStorage.removeItem(saved.conversation);
    setBubbles([]);
    setLast(null);
    setFailed(false);
    setError(null);
  }

  // Callbacks created once (audio player, silence detector, browser events)
  // reach the latest functions through this ref.
  const actions = useRef({ finish, listen: mic.start, retry });
  useEffect(() => {
    actions.current = { finish, listen: mic.start, retry };
  });

  useEffect(() => {
    const onOnline = () => void wait(500).then(() => actions.current.retry());
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []);

  // After a refresh: bring the conversation back, and the turn that had no answer yet.
  const restore = useCallback(async () => {
    const id = sessionStorage.getItem(saved.conversation);
    const turn = sessionStorage.getItem(saved.unanswered);
    if (id) {
      try {
        const before = await api.resume(id);
        if (conversationId.current || unanswered.current) return; // already talking
        conversationId.current = id;
        setLast(before);
        setBubbles(before.turns);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          sessionStorage.removeItem(saved.conversation);
          sessionStorage.removeItem(saved.unanswered);
        }
        return;
      }
    }
    if (turn && !unanswered.current) {
      unanswered.current = JSON.parse(turn) as Turn;
      setBubbles((b) => [...b, { role: "user", text: unanswered.current!.text }]);
      await actions.current.retry();
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(restore);
  }, [restore]);

  async function onMicTap() {
    player.unlock();
    if (mic.state === "listening") {
      await finish();
    } else if (mic.state === "idle") {
      player.stop(); // let the user interrupt the assistant
      setError(null);
      await mic.start();
    }
  }

  return {
    bubbles,
    last,
    thinking,
    mic,
    speaking: player.playing && !thinking,
    error: error ?? mic.error,
    canRetry: !thinking && mic.state === "idle" && (failed || mic.unsent),
    onMicTap,
    retry: () => {
      player.unlock();
      void retry();
    },
    sendTyped: (text: string) => {
      player.unlock();
      mic.cancel(); // typing replaces whatever the mic was hearing
      void send(text);
    },
    reset,
  };
}

/** crypto.randomUUID is missing on plain-http pages, such as a phone opening a laptop's dev server. */
function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
