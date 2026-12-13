"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "./api";
import { newId } from "./newId";
import { allKept, change, forget, keep, secondsOf, tempId, type Kept } from "./offlineQueue";
import { shrinkPhoto } from "./shrinkPhoto";
import { whereAmI } from "./whereAmI";

// How often to look for a connection while something is waiting. The browser's
// "online" event fires when Wi-Fi or data comes back, but not when a weak signal
// that was connected all along starts working again.
const LOOK_EVERY_MS = 20_000;
// A phone asked for its location usually answers within this. A complaint isn't sent without it sooner.
const PLACE_WAIT_MS = 25_000;

/**
 * Complaints recorded with no connection: kept on the phone, and sent by
 * themselves once the server can be reached, with nobody touching anything.
 */
export function useOfflineQueue() {
  const [items, setItems] = useState<Kept[]>([]);
  const [sending, setSending] = useState(false);
  const busy = useRef(false);

  const refresh = useCallback(async () => setItems(await allKept()), []);

  const send = useCallback(async () => {
    if (busy.current || !navigator.onLine) return;
    busy.current = true;
    try {
      const ready = (item: Kept) => !item.filed && !item.failed && !(item.place === "finding" && Date.now() - item.recordedAt < PLACE_WAIT_MS);
      if (!(await allKept()).some(ready) || !(await api.reachable())) return;
      setSending(true);
      // Read again before each one: a number or photo may have been added while the last was sent.
      const tried = new Set<string>();
      for (;;) {
        const next = (await allKept()).find((item) => ready(item) && !tried.has(item.id));
        if (!next) break;
        tried.add(next.id);
        try {
          const { ticket, fields, department } = await api.fileOffline(next);
          const place = [fields.location, fields.city].filter(Boolean).join(", ");
          await change(next.id, { filed: { reference: ticket.reference, description: fields.description, place, department, others: ticket.others } });
          navigator.vibrate?.([60, 80, 60]);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : 0;
          if (status === 422) await change(next.id, { failed: "unheard" });
          else if (status === 400 || status === 413) await change(next.id, { failed: "refused" });
          else {
            // The connection went again, or the server is struggling: leave the rest for the next look.
            await change(next.id, (item) => ({ tries: item.tries + 1 }));
            break;
          }
        }
        await refresh();
      }
    } finally {
      busy.current = false;
      setSending(false);
      await refresh();
    }
  }, [refresh]);

  useEffect(() => {
    // What was kept before this visit, sent now if there is a connection.
    void Promise.resolve().then(refresh).then(send);
    // A moment after the signal returns, so the connection has settled.
    const soon = () => setTimeout(() => void send(), 1000);
    const seen = () => document.visibilityState === "visible" && void send();
    window.addEventListener("online", soon);
    document.addEventListener("visibilitychange", seen);
    return () => {
      window.removeEventListener("online", soon);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [refresh, send]);

  const waiting = items.some((item) => !item.filed && !item.failed);
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => void send(), LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [waiting, send]);

  /** Where the phone is. Asked for without a prompt only if the person already allowed it. */
  const locate = useCallback(
    async (id: string) => {
      await change(id, { place: "finding" });
      await refresh();
      try {
        const { coords } = await whereAmI();
        await change(id, { place: "found", geo: { lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy) } });
      } catch {
        await change(id, { place: "none" });
      }
      await refresh();
      void send();
    },
    [refresh, send],
  );

  /** Keeps a recording that couldn't be sent. Returns once it is safely stored. */
  const keepRecording = useCallback(
    async (wav: Blob) => {
      const item: Kept = { id: newId(), tempId: tempId(), recordedAt: Date.now(), audio: await wav.arrayBuffer(), seconds: secondsOf(wav), place: "none", tries: 0 };
      await keep(item);
      await refresh();
      navigator.vibrate?.([40, 60, 40]);
      const allowed = await navigator.permissions?.query({ name: "geolocation" }).then((p) => p.state === "granted", () => false);
      if (allowed) void locate(item.id);
      else void send();
    },
    [refresh, locate, send],
  );

  const edit = useCallback(
    async (id: string, changes: Partial<Kept>) => {
      await change(id, changes);
      await refresh();
    },
    [refresh],
  );

  return {
    items,
    /** A saved recording is on its way to the server right now. */
    sending,
    keepRecording,
    locate,
    setPhone: (id: string, phone: string) => edit(id, { phone: phone.replace(/\D/g, "").slice(-10) || undefined }),
    addPhoto: async (id: string, file: File) => {
      const photo = await shrinkPhoto(file);
      await edit(id, { photo: await photo.arrayBuffer(), photoType: photo.type || "image/jpeg" });
    },
    remove: async (id: string) => {
      await forget(id);
      await refresh();
    },
    sendNow: () => void send(),
  };
}

