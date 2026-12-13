"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, WS_URL } from "./api";
import { judgeTurn, MIN_VOICE_MS } from "./heardSpeech";
import { hearStreet, newStreetNoise } from "./streetNoise";
import { pcmToWav } from "./wav";

export type MicState = "idle" | "connecting" | "listening" | "finishing";

/**
 * Tap-to-talk live transcription.
 *
 * start():  opens the mic, and streams 16 kHz PCM to the backend over a socket.
 * stop():   tells the server the user finished; resolves with the final text,
 *           or "" (and sets `error`) if there is nothing to send.
 * resend(): like stop(), for a recording that couldn't be sent (`unsent`).
 * cancel(): stops listening and throws the text away.
 *
 * onSilence is called once per turn when the user has spoken and then gone
 * quiet for SILENCE_MS, or never started speaking, or talked for MAX_TURN_MS.
 * The caller then calls stop() exactly as a tap would.
 * While hold(true) is on, only MAX_HOLD_MS ends the turn: letting go does.
 *
 * The socket stays open between turns; the mic is released after each one.
 *
 * Each turn is also recorded here. If the socket is slow, drops or never opens,
 * the recording is sent in one piece instead, so nobody has to repeat themselves.
 */
const SILENCE_MS = 1500;
const NO_SPEECH_MS = 8000;
const MAX_TURN_MS = 20000;
// Under the 30 seconds the speech service takes as one recording.
const MAX_HOLD_MS = 28000;
// How often the voice bars move. The mic reports hundreds of levels a second.
const LEVEL_EVERY_MS = 60;
const SOCKET_OPEN_MS = 5000;
const FINAL_TEXT_MS = 4000;
// When the live socket never opened, the connection is probably gone: don't make
// the caller wait the full time for the recording to upload before saying so.
const WEAK_SIGNAL_UPLOAD_MS = 12_000;
// No answer, too slow, or a gateway that couldn't reach the server.
const UNREACHABLE = [0, 408, 502, 504];

const WORKLET = "/pcm-worklet.js";
// The worklet's code, fetched when the page opens. A first tap with no connection
// can then still open the mic, so the complaint can be recorded and kept.
let workletCode: Promise<string | null> | null = null;
const keepWorklet = () =>
  (workletCode ??= fetch(WORKLET).then(
    (res) => (res.ok ? res.text() : null),
    () => null,
  ));

async function addWorklet(ctx: AudioContext) {
  try {
    await ctx.audioWorklet.addModule(WORKLET);
  } catch (err) {
    const code = await keepWorklet();
    if (!code) throw err;
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    await ctx.audioWorklet.addModule(url).finally(() => URL.revokeObjectURL(url));
  }
}

// One level reading covers 128 samples, about 2.7 ms at 48 kHz.
const BLOCK_SAMPLES = 128;
// Softer than the threshold that ends a turn, so quiet speakers still count.
const SOFT_VOICE = 0.004;

/** `lang` is the conversation's language, such as "kn-IN", or "auto" while it has none (the server then works it out). */
export function useLiveTranscription(lang = "auto", opts: { onSilence?: () => void } = {}) {
  const [state, setState] = useState<MicState>("idle");
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [unsent, setUnsent] = useState(false);
  /** Too loud here to be heard well: this turn, or the last one until this one shows otherwise (streetNoise.ts). */
  const [loud, setLoud] = useState(false);
  const street = useRef(newStreetNoise());

  const wsRef = useRef<WebSocket | null>(null);
  /** The language the open socket listens for. */
  const socketLang = useRef("");
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micName = useRef("");
  /** How the last turn went; see judgeTurn. */
  const verdictRef = useRef<ReturnType<typeof judgeTurn>>("ok");
  const sendingRef = useRef(false);
  /** The last turn's recording couldn't be sent because the server couldn't be reached. */
  const unreachable = useRef(false);
  const holding = useRef(false);
  // The server's speech detector: someone is speaking now, or their final text is still on its way.
  const speaking = useRef(false);
  const awaitingText = useRef(false);
  const recording = useRef<ArrayBuffer[]>([]);
  // The socket carrying this turn, or null while (or if) there is none.
  const live = useRef<WebSocket | null>(null);
  const turnNumber = useRef(0);
  const finalResolver = useRef<((text: string | null) => void) | null>(null);
  const finalText = useRef("");
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const onSilence = useRef(opts.onSilence);
  useEffect(() => {
    onSilence.current = opts.onSilence;
  });
  useEffect(() => void keepWorklet(), []);

  // Silence detection from the mic level. The threshold follows the room's
  // background noise, so steady traffic or hall noise doesn't keep the turn
  // open. (Partial transcripts aren't used: the speech service sometimes
  // "hears" words in silence, which kept turns open.)
  const vad = useRef({ startedAt: 0, lastVoiceAt: 0, heard: false, noise: 0, loudRun: 0, fired: true, peak: 0, voiceMs: 0 });
  const shown = useRef({ at: 0, loudest: 0 });
  const showLevel = (level: number) => {
    const s = shown.current;
    s.loudest = Math.max(s.loudest, level);
    const now = performance.now();
    if (now - s.at < LEVEL_EVERY_MS) return;
    setLevel(s.loudest);
    shown.current = { at: now, loudest: 0 };
  };
  const resetVad = () => {
    const now = performance.now();
    vad.current = { startedAt: now, lastVoiceAt: now, heard: false, noise: 0, loudRun: 0, fired: false, peak: 0, voiceMs: 0 };
    street.current = newStreetNoise();
  };
  const markVoice = () => {
    vad.current.lastVoiceAt = performance.now();
    vad.current.heard = true;
  };
  const checkSilence = (level: number) => {
    const v = vad.current;
    if (v.fired || !sendingRef.current) return;
    const now = performance.now();
    const elapsed = now - v.startedAt;
    v.peak = Math.max(v.peak, level);
    // Background level: drops quickly to the quietest moments, rises slowly,
    // so speech right after the mic opens isn't mistaken for background.
    v.noise = v.noise === 0 ? level : level < v.noise ? v.noise * 0.9 + level * 0.1 : v.noise * 0.999 + level * 0.001;
    const blockMs = (BLOCK_SAMPLES / (ctxRef.current?.sampleRate ?? 48000)) * 1000;
    if (level > Math.max(SOFT_VOICE, v.noise * 2.5)) v.voiceMs += blockMs;
    if (elapsed < 300) return;
    // Said the moment it is known, while holding the button can still help this turn.
    if (!street.current.loud && hearStreet(street.current, level, v.noise, blockMs)) setLoud(true);
    const threshold = Math.max(0.015, v.noise * 2.5);
    if (level > threshold) {
      if (++v.loudRun >= 8) markVoice(); // ~20 ms of sound, not a single click
    } else {
      v.loudRun = 0;
    }
    const quietFor = now - v.lastVoiceAt;
    if (holding.current ? elapsed > MAX_HOLD_MS : (v.heard && quietFor > SILENCE_MS) || (!v.heard && elapsed > NO_SPEECH_MS) || elapsed > MAX_TURN_MS) {
      v.fired = true;
      onSilence.current?.();
    }
  };

  /** The socket stays open between turns so the next tap is quick. */
  const ensureSocket = useCallback(async () => {
    const open = wsRef.current;
    if (open?.readyState === WebSocket.OPEN && socketLang.current === lang) return open;
    // One opened for another language would hear this one wrongly (it translates), so it is replaced.
    if (open) {
      wsRef.current = null;
      open.close();
    }

    const ws = new WebSocket(`${WS_URL}?lang=${encodeURIComponent(lang)}`);
    socketLang.current = lang;
    ws.binaryType = "arraybuffer";
    await new Promise<void>((resolve, reject) => {
      const giveUp = () => {
        ws.close();
        reject(new Error("Could not reach the speech server"));
      };
      const timer = setTimeout(giveUp, SOCKET_OPEN_MS);
      ws.onerror = giveUp;
      ws.onopen = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    // Don't flash words the speech service made up out of silence.
    const showPartial = (text: string) => {
      if (judgeTurn(vad.current, text) === "ok") setPartial(text);
    };
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as { type: string; text?: string; message?: string };
      if (msg.type === "partial") {
        showPartial(msg.text ?? "");
      }
      // The server's speech detector, which music and clatter don't fool (stt.gateway.ts).
      if (msg.type === "speech_start") speaking.current = awaitingText.current = true;
      if (msg.type === "speech_end") speaking.current = false;
      if (msg.type === "speech_end" && live.current === ws && sendingRef.current && !holding.current && !vad.current.fired) {
        vad.current.fired = true;
        onSilence.current?.();
      }
      if (msg.type === "final") {
        awaitingText.current = false;
        finalText.current = [finalText.current, msg.text ?? ""].filter(Boolean).join(" ");
        showPartial(finalText.current);
        finalResolver.current?.(finalText.current);
        finalResolver.current = null;
      }
      if (msg.type === "error") ws.close(); // the recording is used instead
    };
    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      if (live.current !== ws) return;
      live.current = null;
      finalResolver.current?.(null);
      finalResolver.current = null;
    };
    wsRef.current = ws;
    return ws;
  }, [lang]);

  /**
   * The mic is opened for each turn and released as soon as the user stops.
   * While an iPhone holds the mic, it plays sound through the earpiece at low
   * volume or not at all, so keeping it open silenced the spoken replies.
   *
   * The AudioContext is created once, on the first tap, and kept: iPhones only
   * start one from a tap, and the mic is reopened later without one when the
   * app starts listening by itself after a reply.
   */
  const openMic = useCallback(async () => {
    // One that was closed (the screen was torn down and rebuilt) can't be used again.
    if (ctxRef.current?.state === "closed") ctxRef.current = nodeRef.current = null;
    // Kept even if the worklet fails to load, so the next tap tries again with the same one.
    const ctx = (ctxRef.current ??= new AudioContext());
    if (!nodeRef.current) {
      await addWorklet(ctx);
      nodeRef.current = new AudioWorkletNode(ctx, "pcm-processor");
    }
    const node = nodeRef.current;
    node.port.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        if (!sendingRef.current) return;
        recording.current.push(ev.data);
        if (live.current?.readyState === WebSocket.OPEN) live.current.send(ev.data);
      } else if (typeof ev.data?.level === "number") {
        showLevel(ev.data.level);
        checkSilence(ev.data.level);
      }
    };
    // Without a tap (after a refresh) this can wait forever, so don't.
    await Promise.race([ctx.resume(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    if (ctx.state !== "running") throw new Error("माइक दबाकर बोलें। · Tap the mic to speak");

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    streamRef.current = stream;
    micName.current = stream.getAudioTracks()[0]?.label ?? "";
    sourceRef.current = ctx.createMediaStreamSource(stream);
    sourceRef.current.connect(node);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Returns the text if someone really spoke; otherwise explains and returns "". */
  const checkHeard = useCallback((text: string) => {
    const verdict = judgeTurn(vad.current, text);
    verdictRef.current = verdict;
    if (verdict === "ok") return text;
    setPartial("");
    setError(
      verdict === "no-sound"
        ? `आपकी आवाज़ नहीं आ रही, माइक जाँचें। · I can't hear you, check your microphone${micName.current && ` (using: ${micName.current})`}`
        : street.current.loud
          ? "शोर में आवाज़ साफ़ नहीं आई। फ़ोन पास रखें और बटन दबाए रखकर बोलें। · Too loud here to hear you. Hold the phone close and keep the button held while you speak"
          : "कुछ सुनाई नहीं दिया। माइक दबाकर फिर बोलें। · I didn't hear anything. Tap the mic and try again",
    );
    return "";
  }, []);

  const releaseMic = useCallback(() => {
    sourceRef.current?.disconnect();
    sourceRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setLevel(0);
  }, []);

  /** Joins the turn once the socket is open, sending what was said in the meantime. */
  const goLive = useCallback(async () => {
    const turn = turnNumber.current;
    const ws = await ensureSocket().catch(() => null);
    if (!ws || turn !== turnNumber.current || !sendingRef.current) return;
    ws.send(JSON.stringify({ type: "start" }));
    recording.current.forEach((chunk) => ws.send(chunk));
    live.current = ws;
  }, [ensureSocket]);

  const start = useCallback(async () => {
    setError(null);
    setPartial("");
    setUnsent(false);
    unreachable.current = false;
    finalText.current = "";
    speaking.current = awaitingText.current = false;
    recording.current = [];
    live.current = null;
    turnNumber.current++;
    setState("connecting");
    try {
      await openMic();
      resetVad();
      sendingRef.current = true;
      setState("listening");
      signalListening(ctxRef.current);
      void goLive();
    } catch (err) {
      releaseMic();
      setError(
        (err as Error).name === "NotAllowedError"
          ? "माइक की अनुमति दें, या लिखकर बताएँ। · Allow the microphone, or type instead"
          : err instanceof Error ? err.message : "Microphone unavailable",
      );
      setState("idle");
    }
  }, [goLive, openMic, releaseMic]);

  /** Sends the whole recording. If that fails it is kept, for resend(). */
  const sendRecording = useCallback(async (timeoutMs?: number): Promise<string> => {
    setState("finishing");
    setError(null);
    unreachable.current = false;
    try {
      const { transcript } = await api.transcribe(pcmToWav(recording.current), "codemix", timeoutMs, lang);
      setUnsent(false);
      return checkHeard(transcript);
    } catch (err) {
      unreachable.current = err instanceof ApiError && UNREACHABLE.includes(err.status);
      setUnsent(true);
      setError((err as Error).message);
      return "";
    } finally {
      setState("idle");
    }
  }, [checkHeard, lang]);

  const stop = useCallback(async (): Promise<string> => {
    holding.current = false;
    vad.current.fired = true;
    sendingRef.current = false;
    releaseMic();
    // A turn that was heard clearly ends the advice; a loud one keeps it up for the next.
    setLoud(street.current.loud);
    // With no connection the socket can look open for a while yet: don't wait on it.
    if (!navigator.onLine) {
      live.current?.close();
      live.current = null;
    }
    const ws = live.current;
    // The detector already ended the turn and its text is here: no need to wait.
    if (ws && !awaitingText.current && finalText.current) {
      live.current = null;
      setState("idle");
      return checkHeard(finalText.current);
    }
    // Still mid-sentence (a tap to send, or letting go while talking): Sarvam can't
    // finish early, so the turn's recording is sent instead of waiting for it.
    if (ws && speaking.current && vad.current.voiceMs >= MIN_VOICE_MS) {
      live.current = null;
      return sendRecording();
    }
    if (ws?.readyState === WebSocket.OPEN) {
      setState("finishing");
      const text = await new Promise<string | null>((resolve) => {
        const timer = setTimeout(() => finalResolver.current?.(null), FINAL_TEXT_MS);
        finalResolver.current = (t) => {
          clearTimeout(timer);
          finalResolver.current = null;
          resolve(t);
        };
        ws.send(JSON.stringify({ type: "stop" }));
      });
      live.current = null;
      if (text !== null) {
        setState("idle");
        return checkHeard(text);
      }
      ws.close(); // not answering: the next turn opens a new one
    }
    // Nobody spoke, so there is nothing worth uploading.
    if (vad.current.voiceMs < MIN_VOICE_MS) {
      setState("idle");
      return checkHeard("");
    }
    return sendRecording(ws ? undefined : WEAK_SIGNAL_UPLOAD_MS);
  }, [releaseMic, checkHeard, sendRecording]);

  const cancel = useCallback(() => {
    setError(null);
    setUnsent(false);
    unreachable.current = false;
    holding.current = false;
    if (!sendingRef.current) return;
    vad.current.fired = true;
    sendingRef.current = false;
    releaseMic();
    // Its text must not end up in the next turn, so the next turn gets a new socket.
    live.current?.close();
    live.current = null;
    setPartial("");
    setState("idle");
  }, [releaseMic]);

  useEffect(
    () => () => {
      wsRef.current?.close();
      releaseMic();
      void ctxRef.current?.close();
    },
    [releaseMic],
  );

  const heardNobody = useCallback(() => verdictRef.current === "no-speech", []);
  /** The last turn was recorded but the server couldn't be reached to read it. */
  const cantReach = useCallback(() => unreachable.current, []);

  /** While on, a pause doesn't end the turn. Turning it off gives a silent user the full time to start. */
  const hold = useCallback((on: boolean) => {
    holding.current = on;
    const v = vad.current;
    const now = performance.now();
    if (!on && !v.heard) v.startedAt = now;
    if (!on) v.lastVoiceAt = now;
  }, []);
  /** Is the mic open, and has anyone spoken this turn? Read when a button is let go, between renders. */
  const now = useCallback(() => ({ listening: sendingRef.current, spoken: vad.current.voiceMs >= MIN_VOICE_MS }), []);
  /** Phones only start audio when a finger lifts, so the first press there can't record. */
  const opened = useCallback(() => ctxRef.current !== null, []);

  /** This turn's recording as a WAV file, for a second reading. Null if nothing was recorded. */
  const recordingWav = useCallback(() => (recording.current.length ? pcmToWav(recording.current) : null), []);

  return { recordingWav, hold, now, opened, heardNobody, cantReach, state, partial, level, loud, error, unsent, start, stop, resend: () => sendRecording(), cancel };
}

/**
 * A short soft tone, and a tap on phones that allow it, so people know the mic is
 * on without looking: outdoors, the screen is often not in view. It plays in the
 * first 300 ms of the turn, which the pause detector ignores.
 */
function signalListening(ctx: AudioContext | null) {
  navigator.vibrate?.(30); // Android; iPhones don't let web pages vibrate
  if (!ctx || ctx.state !== "running") return;
  const now = ctx.currentTime;
  const tone = ctx.createOscillator();
  const volume = ctx.createGain();
  tone.type = "sine";
  tone.frequency.setValueAtTime(880, now);
  tone.frequency.exponentialRampToValueAtTime(1320, now + 0.12);
  volume.gain.setValueAtTime(0.0001, now);
  volume.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
  volume.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
  tone.connect(volume).connect(ctx.destination);
  tone.start(now);
  tone.stop(now + 0.2);
}
