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
// What the server accepts as a photo, with room to spare under its 6 MB limit.
const PHOTO_TYPES = /^image\/(jpeg|png|webp)$/;
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
// A recording the server couldn't file is tried again after 20 s, then 40 s, 80 s… up to this.
const LONGEST_WAIT_MS = 5 * 60_000;

/** Is it this item's turn? Not while its location is being found, or just after the server couldn't file it. */
function ready(item: Kept, now = Date.now()): boolean {
  if (item.filed || item.failed) return false;
  if (item.place === "finding" && now - (item.findingSince ?? item.recordedAt) < PLACE_WAIT_MS) return false;
  const wait = Math.min(LOOK_EVERY_MS * 2 ** (item.tries - 1), LONGEST_WAIT_MS);
  return !(item.tries > 0 && item.triedAt && now - item.triedAt < wait);
}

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
      if (!(await allKept()).some((item) => ready(item)) || !(await api.reachable())) return;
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
          else if ((status === 400 || status === 413) && next.photo) {
            // Most likely the photo, too large or in a format the server can't read. The complaint matters more: send it without.
            await change(next.id, { photo: undefined, photoType: undefined });
            tried.delete(next.id);
          } else if (status === 400 || status === 413) await change(next.id, { failed: "refused" });
          // The connection went again: leave the rest for the next look.
          else if (status === 0 || status === 408) break;
          // The server answered, but couldn't file this one. It waits longer each time, and the others still get their turn.
          else await change(next.id, (item) => ({ tries: item.tries + 1, triedAt: Date.now() }));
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
      await change(id, { place: "finding", findingSince: Date.now() });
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
    /** False if the photo can't be used: a format the phone couldn't convert (HEIC on some), or too large. */
    addPhoto: async (id: string, file: File) => {
      const photo = await shrinkPhoto(file);
      if (!PHOTO_TYPES.test(photo.type) || photo.size > PHOTO_MAX_BYTES) return false;
      await edit(id, { photo: await photo.arrayBuffer(), photoType: photo.type });
      return true;
    },
    remove: async (id: string) => {
      await forget(id);
      await refresh();
    },
    sendNow: () => void send(),
  };
}

