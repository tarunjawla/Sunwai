"use client";

import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import "leaflet/dist/leaflet.css";
import type { Say } from "@/lib/language";

export interface Point {
  lat: number;
  lng: number;
}

interface Props {
  /** Where to open: the phone's location, the place the caller said, or the middle of India. */
  center: Point | null;
  say: Say;
  onPick: (point: Point) => void;
  onClose: () => void;
}

const INDIA: Point = { lat: 22.5, lng: 79 };

/**
 * A map with a pin the caller drags, or moves by tapping, for when GPS can't
 * find them or finds the wrong spot. Free OpenStreetMap tiles; the map library
 * is only downloaded when this opens.
 */
export function MapPicker({ center, say, onPick, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const pin = useRef<Marker | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    dialog.current?.showModal();
    let map: LeafletMap | null = null;
    let gone = false;
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      const start = center ?? INDIA;
      map = L.map(box.current, { zoomControl: true }).setView([start.lat, start.lng], center ? 17 : 5);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "© OpenStreetMap",
      }).addTo(map);
      // Drawn here instead of the library's image files, which a bundler can't find.
      const icon = L.divIcon({
        className: "",
        html: '<div style="width:28px;height:28px;border-radius:50% 50% 50% 0;background:#43379c;border:3px solid #fff;transform:rotate(-45deg);box-shadow:0 1px 4px rgb(0 0 0/.4)"></div>',
        iconSize: [28, 28],
        iconAnchor: [14, 28],
      });
      pin.current = L.marker([start.lat, start.lng], { draggable: true, icon, keyboard: true }).addTo(map);
      map.on("click", (e) => pin.current?.setLatLng(e.latlng));
      setReady(true);
    });
    return () => {
      gone = true;
      map?.remove();
    };
  }, [center]);

  function pick() {
    const at = pin.current?.getLatLng();
    if (at) onPick({ lat: at.lat, lng: at.lng });
  }

  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-label={say("नक्शे पर जगह चुनें", "Choose the place on the map")}
      className="m-auto h-[min(42rem,100dvh)] w-[min(40rem,100vw)] max-w-none rounded-xl bg-paper p-0 text-ink backdrop:bg-ink/60 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:rounded-none"
    >
      <div className="flex h-full flex-col">
        <p className="px-4 pt-3 pb-2 text-lg leading-snug font-semibold">
          {say("पिन को खींचकर, या नक्शे पर टैप करके, सही जगह पर रखिए", "Drag the pin, or tap the map, to mark the exact spot")}
        </p>
        <div ref={box} className="min-h-0 flex-1 bg-line" />
        {!ready && <p className="px-4 py-2 text-sm text-muted">{say("नक्शा खुल रहा है…", "Opening the map…")}</p>}
        <div className="grid grid-cols-2 gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button type="button" onClick={() => dialog.current?.close()} className="min-h-12 rounded-xl border-2 border-ink text-lg font-medium">
            {say("रहने दें", "Cancel")}
          </button>
          <button type="button" onClick={pick} disabled={!ready} className="min-h-12 rounded-xl bg-ink text-lg font-medium text-white disabled:opacity-60">
            {say("यही जगह है", "This is the spot")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
