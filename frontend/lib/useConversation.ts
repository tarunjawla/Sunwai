"use client";

import { digitsInDraft } from "./draftNumbers";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type Answer, type Speech, type TurnResponse } from "./api";
import { momentOf, PHRASES, phrasesFor, pickOther, recordingOf, type Moment } from "./phrases";
import { languageOf, listenFor, spokenOf, type Spoken } from "./language";
import { newId } from "./newId";
import { useLiveTranscription } from "./useLiveTranscription";
import { usePlayer } from "./usePlayer";

/**
 * listening: it's the person's turn. thinking: working out what they said.
 * speaking: the reply is playing. opening: the mic is being turned on.
 */
export type Phase = "idle" | "opening" | "listening" | "thinking" | "speaking";

/** What the user said, with an id so the server can tell a repeat from a new turn. */
interface Turn {
  text: string;
  turnId: string;
  /** The same recording read a second way, when the caller was asked for their number. */
  heardAgain?: string;
}

// A second reading of a phone number is worth waiting for, but not for long.
const SECOND_READING_MS = 2500;

// Kept for this browser tab only, so a refresh carries on but a new visitor starts afresh.
const saved = {
  conversation: "conversation-id",
  unanswered: "unanswered-turn",
};

// A press longer than this is a hold; people also let go just before their last word ends.
export const HOLD_MS = 400;
const TAIL_MS = 250;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The whole conversation: listens, sends what was said, plays the reply and
 * listens again. When something fails, nothing said is lost: `retry` picks up
 * from the step that failed, and runs by itself when the internet comes back.
 */
export function useConversation(opts: { onCantSend?: (recording: Blob) => void } = {}) {
  const [last, setLast] = useState<Answer | null>(null);
  const mic = useLiveTranscription(listenFor(last), { onSilence: () => void actions.current.finish(true) });
  const player = usePlayer();
  // The latest exchange. Everything understood so far is on the receipt.
  const [heard, setHeard] = useState("");
  const [reply, setReply] = useState("");
  const [speech, setSpeech] = useState<Speech | null>(null);
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const conversationId = useRef<string | undefined>(undefined);
  const unanswered = useRef<Turn | null>(null);
  const [failed, setFailed] = useState(false);
  const silentTurns = useRef(0);
  /** The press being held: when it began, and whether it opened the mic. */
  const press = useRef<{ at: number; opening: boolean } | null>(null);
  const [holding, setHolding] = useState(false);
  const visit = useRef(0); // goes up with every "New complaint"

  // Short phrases said while the AI thinks, so there's no dead air. Fetched
  // ahead, because one that arrives late would only delay the reply. To save
  // data on weak networks: nothing until someone starts, then only what the
  // first answer needs in both languages, then only the caller's language.
  const recordings = useRef(new Map<string, string>());
  const requested = useRef(new Set<string>());
  const [phrase, setPhrase] = useState<string | null>(null);
  /** The caller asked, by voice, for the phone's location or the map. */
  const [locationAsk, setLocationAsk] = useState<{ kind: "gps" | "map"; id: number } | null>(null);
  const lastPhrase = useRef<string | null>(null);
  function fetchPhrases(langs: Spoken[], moments = Object.keys(PHRASES) as Moment[]) {
    for (const moment of moments)
      for (const lang of langs)
        for (const text of phrasesFor(lang, moment)) {
          const file = recordingOf(lang, moment, text);
          if (requested.current.has(file)) continue;
          requested.current.add(file);
          fetchBase64(file)
            .then((clip) => recordings.current.set(file, clip))
            .catch(() => requested.current.delete(file));
        }
  }
  const starting = () => fetchPhrases(["hi", "en"], ["problem", "other"]);

  /** Says something that fits what was just asked and answered. */
  function acknowledge(said: string) {
    hush();
    const lang = last ? spokenOf(last.replyLanguage) : languageOf(said);
    const moment = momentOf(last, reply, said);
    const text = pickOther(phrasesFor(lang, moment), lastPhrase.current);
    lastPhrase.current = text;
    setPhrase(text);
    const clip = recordings.current.get(recordingOf(lang, moment, text));
    if (clip) player.play([clip], "audio/mpeg");
  }

  // Goes up whenever playback is stopped, so voice still arriving for an old reply is dropped.
  const replyToken = useRef(0);
  function hush() {
    replyToken.current++;
    player.stop();
  }

  /**
   * Plays the first sentence at once and voices the rest while it plays, in
   * order. The mic opens after the last one, as with a whole reply.
   */
  function speakInParts(res: TurnResponse) {
    const later = res.laterSentences ?? [];
    if (!later.length) return speak(res, res.audio);
    const token = ++replyToken.current;
    const expectsAnswer = (res.stage === "collecting" || res.stage === "confirming") && !res.action;
    player.play(res.audio, res.audioMimeType);
    const coming = later.map((sentence) => api.speak(sentence, res.replyLanguage).catch(() => null));
    void (async () => {
      const clips = [...res.audio];
      for (const next of coming) {
        const clip = await next;
        if (token !== replyToken.current) return; // interrupted, or a new turn began
        if (clip) {
          clips.push(clip.audioBase64);
          player.play([clip.audioBase64], res.audioMimeType);
        }
      }
      setSpeech({ ...res, audio: clips }); // so "Hear it again" plays all of it
      if (expectsAnswer) player.then(() => void actions.current.listen());
    })();
  }

  function setUnanswered(turn: Turn | null) {
    unanswered.current = turn;
    if (turn) sessionStorage.setItem(saved.unanswered, JSON.stringify(turn));
    else sessionStorage.removeItem(saved.unanswered);
  }

  /** Plays clips. Once a question has been spoken, the mic turns on by itself. */
  function speak(answer: Pick<Answer, "stage" | "action"> & Speech, clips: string[]) {
    // After "use my location" the app is busy with the location, and carries on by itself.
    const expectsAnswer = (answer.stage === "collecting" || answer.stage === "confirming") && !answer.action;
    player.play(clips, answer.audioMimeType, expectsAnswer ? () => void actions.current.listen() : undefined);
  }

  async function ask(turn: Turn, secondReading?: Promise<string | null>) {
    setUnanswered(turn);
    acknowledge(turn.text);
    setThinking(true);
    setFailed(false);
    setError(null);
    try {
      if (secondReading) {
        const again = await secondReading;
        if (unanswered.current !== turn) return; // "New complaint" was pressed meanwhile
        if (again) setUnanswered((turn = { ...turn, heardAgain: again }));
      }
      const res = await api.turn(turn.text, turn.turnId, conversationId.current, turn.heardAgain);
      if (unanswered.current !== turn) return; // "New complaint" was pressed meanwhile
      setUnanswered(null);
      conversationId.current = res.conversationId;
      sessionStorage.setItem(saved.conversation, res.conversationId);
      // A "thank you" after filing must not take the number off the receipt.
      setLast((before) => ({ ...res, ticket: res.ticket ?? (res.stage === "confirmed" ? (before?.ticket ?? null) : null) }));
      setReply(res.reply);
      fetchPhrases([spokenOf(res.replyLanguage)]);
      setSpeech(res);
      speakInParts(res);
      if (res.action) setLocationAsk({ kind: res.action, id: Date.now() });
    } catch (err) {
      if (unanswered.current !== turn) return;
      // Sending a refused turn again can't help; a dropped connection can.
      const refused = err instanceof ApiError && [400, 404].includes(err.status);
      if (refused) setUnanswered(null);
      setFailed(!refused);
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setThinking(false);
      setPhrase(null);
    }
  }

  async function send(text: string, secondReading?: Promise<string | null>) {
    const clean = text.trim();
    if (!clean) return;
    silentTurns.current = 0;
    setHeard(clean);
    // Something said earlier that got no answer goes along with it.
    const earlier = unanswered.current?.text;
    await ask({ text: earlier ? `${earlier} ${clean}` : clean, turnId: newId() }, secondReading);
  }

  /** Stop listening and send what was heard: on a tap, or by itself after a pause. */
  async function finish(byItself = false) {
    const during = visit.current;
    endPress();
    const text = await mic.stop();
    if (during !== visit.current) return;
    if (text) return send(text, askedForNumber() ? readAgain() : undefined);
    if (mic.cantReach() && keepOffline()) return;
    // Nobody answered: ask the question once more, then leave it to them. The
    // last clip is the question itself, so a long read-back isn't repeated.
    if (byItself && mic.heardNobody() && last && speech?.audio.length && silentTurns.current++ === 0) {
      mic.cancel(); // clears the "didn't hear anything" message
      speak({ ...last, ...speech }, speech.audio.slice(-1));
    }
  }

  /**
   * A new complaint spoken with no connection is handed over to be kept on the
   * phone and filed when the signal returns. An answer to a question is not: the
   * conversation it belongs to is on the server, so it waits for "Send again".
   */
  function keepOffline(): boolean {
    const recording = mic.recordingWav();
    const fresh = !conversationId.current || last?.stage === "confirmed" || last?.stage === "cancelled";
    if (!recording || !fresh || !opts.onCantSend) return false;
    reset(); // also clears the "no connection" message: the recording is safe now
    opts.onCantSend(recording);
    return true;
  }

  /** Was the last question for the caller's mobile number? */
  function askedForNumber() {
    if (last?.stage !== "collecting") return false;
    if (/मोबाइल|mobile|नंबर|number/i.test(reply)) return true;
    // In the other languages the question isn't matched by its words: the number is simply what is still missing.
    const others = !["hi", "en"].includes(spokenOf(last.replyLanguage));
    return others && !last.fields.phone && Boolean(last.fields.location && last.fields.city);
  }

  /** The turn's recording read again in "transcribe" mode. Null if it is slow or fails: then the turn goes as it is. */
  function readAgain(): Promise<string | null> {
    const wav = mic.recordingWav();
    if (!wav) return Promise.resolve(null);
    return Promise.race([
      api.transcribe(wav, "transcribe", undefined, listenFor(last)).then((r) => r.transcript || null),
      wait(SECOND_READING_MS).then(() => null),
    ]).catch(() => null);
  }

  /** Carries on from the step that failed, with what the user already said. */
  async function retry() {
    if (thinking) return;
    if (unanswered.current) await ask(unanswered.current);
    else if (mic.unsent) await send(await mic.resend());
  }

  function reset() {
    visit.current++;
    endPress();
    hush();
    mic.cancel();
    conversationId.current = undefined;
    setUnanswered(null);
    sessionStorage.removeItem(saved.conversation);
    silentTurns.current = 0;
    setHeard("");
    setReply("");
    setSpeech(null);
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
        fetchPhrases([spokenOf(before.replyLanguage)]);
        setHeard(before.turns.findLast((t) => t.role === "user")?.text ?? "");
        setReply(before.turns.findLast((t) => t.role === "assistant")?.text ?? "");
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
      setHeard(unanswered.current.text);
      await actions.current.retry();
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(restore);
  }, [restore]);

  async function onMicTap() {
    starting();
    player.unlock();
    if (mic.state === "listening") {
      await finish();
    } else if (mic.state === "idle") {
      hush(); // let the user interrupt the assistant
      setError(null);
      await mic.start();
    }
  }

  function endPress() {
    press.current = null;
    setHolding(false);
  }

  /**
   * The mic or Space went down. Listens at once, so no words are lost; what the
   * press means is decided in onRelease. Returns false if it can't start from
   * here, and should be treated as a tap once it is let go.
   */
  function onPress(startsAudio: boolean): boolean {
    const opening = mic.state === "idle";
    if (thinking || (!opening && mic.state !== "listening") || (!startsAudio && !mic.opened())) return false;
    starting();
    player.unlock();
    mic.hold(true);
    setHolding(true);
    press.current = { at: performance.now(), opening };
    if (opening) {
      hush();
      setError(null);
      void mic.start();
    }
    return true;
  }

  /** Let go. `interrupted`: the press was cut short, by another window or the phone itself. */
  async function onRelease(interrupted = false) {
    const pressed = press.current;
    if (!pressed) return;
    endPress();
    mic.hold(false); // from here a pause ends the turn, as after a tap
    const long = performance.now() - pressed.at >= HOLD_MS;
    if (interrupted || !mic.now().listening) return;
    // A slow tap with nothing said is still a tap.
    if (long ? !mic.now().spoken && !mic.partial : pressed.opening) return;
    if (long) {
      const during = visit.current;
      await wait(TAIL_MS);
      if (during !== visit.current || !mic.now().listening) return;
    }
    await finish();
  }

  const phase: Phase =
    thinking || mic.state === "finishing" ? "thinking"
    : mic.state === "listening" ? "listening"
    : mic.state === "connecting" ? "opening"
    : player.playing ? "speaking"
    : "idle";

  const drafting = phase === "listening" || mic.state === "finishing";
  return {
    phase,
    last,
    reply,
    /** What the person is saying, or said last. */
    // While the caller speaks, the screen shows Sarvam's quick draft: spoken
    // digits become numbers, and it is drawn lighter until the final text comes.
    heard: drafting ? digitsInDraft(mic.partial) : heard,
    heardIsDraft: drafting && Boolean(mic.partial),
    /** What is being said while the AI works out a reply. */
    phrase,
    locationAsk,
    level: mic.level,
    /** Too loud here to be heard well: say so, and how to be heard. */
    loud: mic.loud,
    error: error ?? mic.error,
    canRetry: phase === "idle" && (failed || mic.unsent),
    onMicTap,
    onPress,
    onRelease,
    /** The mic or Space is being held down. */
    holding,
    retry: () => {
      player.unlock();
      void retry();
    },
    /** Typed words, or a button that stands for them. */
    sendText: (text: string) => {
      starting();
      player.unlock();
      mic.cancel(); // replaces whatever the mic was hearing
      void send(text);
    },
    canReplay: Boolean(speech?.audio.length) && (phase === "idle" || phase === "listening"),
    replay: () => {
      player.unlock();
      mic.cancel();
      if (last && speech) speak({ ...last, ...speech }, speech.audio);
    },
    reset,
    startAgain: () => {
      player.unlock();
      reset();
      void mic.start();
    },
  };
}

async function fetchBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  let binary = "";
  for (const byte of new Uint8Array(await res.arrayBuffer())) binary += String.fromCharCode(byte);
  return btoa(binary);
}

