"use client";

import { useCallback, useRef, useState } from "react";

// A 50 ms silent WAV, played once from a tap to unlock audio on iPhone.
const SILENCE = (() => {
  const samples = 400; // 50 ms at 8 kHz, 8-bit mono
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const ascii = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const wav = [
    ...ascii("RIFF"), ...u32(36 + samples), ...ascii("WAVEfmt "), ...u32(16), ...u16(1), ...u16(1),
    ...u32(8000), ...u32(8000), ...u16(1), ...u16(8), ...ascii("data"), ...u32(samples),
    ...new Array(samples).fill(128),
  ];
  let binary = "";
  for (const b of wav) binary += String.fromCharCode(b);
  return `data:audio/wav;base64,${typeof btoa === "function" ? btoa(binary) : ""}`;
})();

/**
 * Plays clips one after another.
 *
 * One audio element is used for every clip. iPhone Safari only lets a page play
 * sound that starts from a tap, so the element is "unlocked" on the first tap
 * and reused afterwards; a new Audio() per clip, created after the AI replies,
 * is silently blocked there.
 */
export function usePlayer() {
  const [playing, setPlaying] = useState(false);
  const element = useRef<HTMLAudioElement | null>(null);
  const queue = useRef<string[]>([]);
  const whenDone = useRef<(() => void) | null>(null);

  const getElement = useCallback(() => {
    if (element.current) return element.current;
    const el = new Audio();
    const playNext = () => {
      const src = queue.current.shift();
      if (src) {
        el.src = src;
        el.play().catch((err: Error) => {
          // Blocked until the next tap (after a page refresh): show the text only,
          // and don't open the mic by itself.
          if (err.name !== "NotAllowedError") return;
          queue.current = [];
          whenDone.current = null;
          setPlaying(false);
        });
        return;
      }
      setPlaying(false);
      const done = whenDone.current;
      whenDone.current = null;
      done?.();
    };
    el.onended = playNext;
    el.onerror = playNext; // skip a broken clip instead of going quiet
    element.current = el;
    return el;
  }, []);

  /** Call at the start of every tap handler, before any await. */
  const unlock = useCallback(() => {
    const el = getElement();
    if (el.dataset.unlocked) return;
    el.dataset.unlocked = "1";
    el.src = SILENCE;
    void el.play().catch(() => {});
  }, [getElement]);

  const stop = useCallback(() => {
    queue.current = [];
    whenDone.current = null;
    setPlaying(false);
    const el = element.current;
    if (el && el.src !== SILENCE) el.pause();
  }, []);

  /** Adds clips after whatever is playing. `done` runs once everything has been played. */
  const play = useCallback(
    (clips: string[], mimeType: string, done?: () => void) => {
      if (!clips.length) return;
      whenDone.current = done ?? null;
      queue.current.push(...clips.map((clip) => `data:${mimeType};base64,${clip}`));
      setPlaying(true);
      const el = getElement();
      if (el.paused || el.ended) el.onended?.(new Event("ended"));
    },
    [getElement],
  );

  /** Runs `done` once everything queued has played, or now if nothing is playing. */
  const then = useCallback((done: () => void) => {
    const el = element.current;
    const busy = queue.current.length > 0 || Boolean(el && el.src !== SILENCE && !el.paused && !el.ended);
    if (busy) whenDone.current = done;
    else done();
  }, []);

  return { playing, unlock, play, stop, then };
}
