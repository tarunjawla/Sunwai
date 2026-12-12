"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api";
import { judgeTurn } from "./heardSpeech";

export type MicState = "idle" | "connecting" | "listening" | "finishing";

/**
 * Tap-to-talk live transcription.
 *
 * start():  opens the mic and a socket to the backend, streams 16 kHz PCM.
 * stop():   tells the server the user finished; resolves with the final text,
 *           or "" (and sets `error`) if the mic didn't pick up any speech.
 * cancel(): stops listening and throws the text away.
 *
 * onSilence is called once per turn when the user has spoken and then gone
 * quiet for SILENCE_MS, or never started speaking, or talked for MAX_TURN_MS.
 * The caller then calls stop() exactly as a tap would.
 *
 * The socket stays open between turns; the mic is released after each one.
 */
const SILENCE_MS = 1500;
const NO_SPEECH_MS = 8000;
const MAX_TURN_MS = 20000;

// One level reading covers 128 samples, about 2.7 ms at 48 kHz.
const BLOCK_SAMPLES = 128;
// Softer than the threshold that ends a turn, so quiet speakers still count.
const SOFT_VOICE = 0.004;

export function useLiveTranscription(lang = "hi-IN", opts: { onSilence?: () => void } = {}) {
  const [state, setState] = useState<MicState>("idle");
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const micName = useRef("");
  const sendingRef = useRef(false);
  const finalResolver = useRef<((text: string) => void) | null>(null);
  const finalText = useRef("");
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const onSilence = useRef(opts.onSilence);
  useEffect(() => {
    onSilence.current = opts.onSilence;
  });

  // Silence detection from the mic level. The threshold follows the room's
  // background noise, so steady traffic or hall noise doesn't keep the turn
  // open. (Partial transcripts aren't used: the speech service sometimes
  // "hears" words in silence, which kept turns open.)
  const vad = useRef({ startedAt: 0, lastVoiceAt: 0, heard: false, noise: 0, loudRun: 0, fired: true, peak: 0, voiceMs: 0 });
  const resetVad = () => {
    const now = performance.now();
    vad.current = { startedAt: now, lastVoiceAt: now, heard: false, noise: 0, loudRun: 0, fired: false, peak: 0, voiceMs: 0 };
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
    if (level > Math.max(SOFT_VOICE, v.noise * 2.5)) v.voiceMs += (BLOCK_SAMPLES / (ctxRef.current?.sampleRate ?? 48000)) * 1000;
    if (elapsed < 300) return;
    const threshold = Math.max(0.015, v.noise * 2.5);
    if (level > threshold) {
      if (++v.loudRun >= 8) markVoice(); // ~20 ms of sound, not a single click
    } else {
      v.loudRun = 0;
    }
    const quietFor = now - v.lastVoiceAt;
    if ((v.heard && quietFor > SILENCE_MS) || (!v.heard && elapsed > NO_SPEECH_MS) || elapsed > MAX_TURN_MS) {
      v.fired = true;
      onSilence.current?.();
    }
  };

  /** The socket stays open between turns so the next tap is quick. */
  const ensureSocket = useCallback(async () => {
    if (wsRef.current?.readyState === WebSocket.OPEN) return wsRef.current;

    const ws = new WebSocket(`${WS_URL}?lang=${encodeURIComponent(lang)}`);
    ws.binaryType = "arraybuffer";
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("Could not reach the speech server"));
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
      if (msg.type === "final") {
        finalText.current = [finalText.current, msg.text ?? ""].filter(Boolean).join(" ");
        showPartial(finalText.current);
        finalResolver.current?.(finalText.current);
        finalResolver.current = null;
      }
      if (msg.type === "error") setError(msg.message ?? "Speech error");
    };
    ws.onclose = () => {
      wsRef.current = null;
      setState("idle");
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
  const openMic = useCallback(async (ws: WebSocket) => {
    if (!ctxRef.current) {
      const ctx = new AudioContext();
      ctxRef.current = ctx;
      await ctx.audioWorklet.addModule("/pcm-worklet.js");
      nodeRef.current = new AudioWorkletNode(ctx, "pcm-processor");
    }
    const ctx = ctxRef.current;
    const node = nodeRef.current!;
    node.port.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        if (sendingRef.current && ws.readyState === WebSocket.OPEN) ws.send(ev.data);
      } else if (typeof ev.data?.level === "number") {
        setLevel(ev.data.level);
        checkSilence(ev.data.level);
      }
    };
    await ctx.resume();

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
    if (verdict === "ok") return text;
    setPartial("");
    setError(
      verdict === "no-sound"
        ? `आपकी आवाज़ नहीं आ रही, माइक जाँचें। · I can't hear you, check your microphone${micName.current && ` (using: ${micName.current})`}`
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

  const start = useCallback(async () => {
    setError(null);
    setPartial("");
    finalText.current = "";
    setState("connecting");
    try {
      const ws = await ensureSocket();
      await openMic(ws);
      ws.send(JSON.stringify({ type: "start" }));
      resetVad();
      sendingRef.current = true;
      setState("listening");
    } catch (err) {
      releaseMic();
      setError(err instanceof Error ? err.message : "Microphone unavailable");
      setState("idle");
    }
  }, [ensureSocket, openMic, releaseMic]);

  const stop = useCallback((): Promise<string> => {
    vad.current.fired = true;
    sendingRef.current = false;
    releaseMic();
    setState("finishing");
    return new Promise((resolve) => {
      // If no final transcript arrives (e.g. silence), give up after 4 s.
      const timeout = setTimeout(() => {
        finalResolver.current = null;
        setState("idle");
        resolve(checkHeard(finalText.current));
      }, 4000);
      finalResolver.current = (text) => {
        clearTimeout(timeout);
        setState("idle");
        resolve(checkHeard(text));
      };
      wsRef.current?.send(JSON.stringify({ type: "stop" }));
    });
  }, [releaseMic, checkHeard]);

  const cancel = useCallback(() => {
    if (!sendingRef.current) return;
    vad.current.fired = true;
    sendingRef.current = false;
    releaseMic();
    finalResolver.current = null;
    wsRef.current?.send(JSON.stringify({ type: "stop" }));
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

  return { state, partial, level, error, start, stop, cancel };
}
