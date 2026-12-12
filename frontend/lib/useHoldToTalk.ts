"use client";

import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";
import { HOLD_MS } from "./useConversation";

interface Options {
  /** Returns false if listening can't begin from this press. See useConversation. */
  press: (startsAudio: boolean) => boolean;
  release: (interrupted?: boolean) => void;
  tap: () => void;
  enabled: boolean;
}

// A press is also reported as a click afterwards, which must not count twice.
const SAME_PRESS_MS = 700;

/** Hold the mic button, or Space, to talk. Quick presses still work as taps. */
export function useHoldToTalk(options: Options) {
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  const [letGo, setLetGo] = useState(false);
  const letGoTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const firstHold = useRef(false);
  const handledAt = useRef(-Infinity);

  useEffect(() => {
    const clickDue = () => {
      if (handledAt.current === Infinity) handledAt.current = performance.now();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space" || e.ctrlKey || e.metaKey || e.altKey || !latest.current.enabled) return;
      // Space keeps its usual job in text boxes and on every other button.
      const target = e.target as HTMLElement;
      if (target.closest("input, textarea, select, a, button:not([data-talk]), [contenteditable]")) return;
      e.preventDefault(); // it would scroll the page
      if (!e.repeat) latest.current.press(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      if ((e.target as HTMLElement).closest?.("[data-talk]")) e.preventDefault(); // or it also clicks
      latest.current.release();
    };
    const onPointerUp = () => {
      clickDue();
      clearTimeout(letGoTimer.current);
      setLetGo(false);
      latest.current.release();
    };
    const onInterrupted = () => {
      clickDue();
      clearTimeout(letGoTimer.current);
      firstHold.current = false;
      setLetGo(false);
      latest.current.release(true);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onInterrupted);
    window.addEventListener("blur", onInterrupted);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onInterrupted);
      window.removeEventListener("blur", onInterrupted);
      clearTimeout(letGoTimer.current);
    };
  }, []);

  const button: ButtonHTMLAttributes<HTMLButtonElement> = {
    onPointerDown: (e) => {
      if (e.button !== 0 || !e.isPrimary || !options.enabled) return;
      const mouse = e.pointerType === "mouse";
      if (options.press(mouse)) {
        handledAt.current = Infinity;
      } else if (!mouse) {
        letGoTimer.current = setTimeout(() => {
          firstHold.current = true;
          setLetGo(true);
        }, HOLD_MS);
      }
    },
    // iPhones don't report a long press as a click, so the first one is acted on here.
    onTouchEnd: () => {
      if (!firstHold.current) return;
      firstHold.current = false;
      handledAt.current = performance.now();
      options.tap();
    },
    onClick: () => {
      if (performance.now() - handledAt.current > SAME_PRESS_MS) options.tap();
    },
    onContextMenu: (e) => e.preventDefault(),
  };

  return { button, letGo };
}
