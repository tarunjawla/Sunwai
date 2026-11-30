"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { WS_URL } from "./api";

export type MicState = "idle" | "connecting" | "listening" | "finishing";

/**
 * Tap-to-talk live transcription.
 *
 * start(): opens the mic and a socket to the backend, streams 16 kHz PCM.
 * stop():  tells the server the user finished; resolves with the final text.
 *
 * The socket and mic stay open between turns so the next tap is instant.
 */
export function useLiveTranscription(lang = "hi-IN") {
  const [state, setState] = useState<MicState>("idle");
  const [partial, setPartial] = useState("");
  const [level, setLevel] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ctxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sendingRef = useRef(false);
  const finalResolver = useRef<((text: string) => void) | null>(null);
  const finalText = useRef("");

  const ensureConnected = useCallback(async () => {
    if (wsRef.current?.readyState === WebSocket.OPEN && ctxRef.current) return;

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    streamRef.current = stream;

    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule("/pcm-worklet.js");
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "pcm-processor");
    source.connect(node);
    ctxRef.current = ctx;

    const ws = new WebSocket(`${WS_URL}?lang=${encodeURIComponent(lang)}`);
    ws.binaryType = "arraybuffer";
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error("Could not reach the speech server"));
    });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data as string) as { type: string; text?: string; message?: string };
      if (msg.type === "partial") setPartial(msg.text ?? "");
      if (msg.type === "final") {
        finalText.current = [finalText.current, msg.text ?? ""].filter(Boolean).join(" ");
        setPartial(finalText.current);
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

    node.port.onmessage = (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        if (sendingRef.current && ws.readyState === WebSocket.OPEN) ws.send(ev.data);
      } else if (typeof ev.data?.level === "number") {
        setLevel(ev.data.level);
      }
    };
  }, [lang]);

  const start = useCallback(async () => {
    setError(null);
    setPartial("");
    finalText.current = "";
    setState("connecting");
    try {
      await ensureConnected();
      await ctxRef.current?.resume();
      wsRef.current?.send(JSON.stringify({ type: "start" }));
      sendingRef.current = true;
      setState("listening");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Microphone unavailable");
      setState("idle");
    }
  }, [ensureConnected]);

  const stop = useCallback((): Promise<string> => {
    sendingRef.current = false;
    setState("finishing");
    return new Promise((resolve) => {
      // If no final transcript arrives (e.g. silence), give up after 4 s.
      const timeout = setTimeout(() => {
        finalResolver.current = null;
        setState("idle");
        resolve(finalText.current);
      }, 4000);
      finalResolver.current = (text) => {
        clearTimeout(timeout);
        setState("idle");
        resolve(text);
      };
      wsRef.current?.send(JSON.stringify({ type: "stop" }));
    });
  }, []);

  useEffect(
    () => () => {
      wsRef.current?.close();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void ctxRef.current?.close();
    },
    [],
  );

  return { state, partial, level, error, start, stop };
}
