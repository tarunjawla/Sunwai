"use client";

import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import "leaflet/dist/leaflet.css";
import { api, type Geo, type Ticket } from "@/lib/api";
import { categoryOf } from "@/lib/categories";
import { deadlineLine, deadlineOf } from "@/lib/deadlines";

interface Props {
  /** The complaints the list would show, already filtered and grouped by spot. */
  tickets: Ticket[];
  now: number;
  /** How many people reported this spot. */
  reports: (t: Ticket) => number;
  onOpen: (t: Ticket) => void;
}

interface Point {
  lat: number;
  lng: number;
  /** From what the caller said, not a pin: the spot is roughly right. */
  rough: boolean;
}

const COLOURS = { danger: "#b3261e", waiting: "#43379c", fixed: "#2c6e3f", closed: "#5d5b54" };
const INDIA = { lat: 22.5, lng: 79 };

/** Spoken places looked up once per tab. The lookup service allows one a second. */
const found = new Map<string, { lat: number; lng: number } | null>();
async function lookUp(place: string) {
  if (!found.has(place)) {
    found.set(place, (await api.findPlace(place).catch(() => ({ place: null }))).place);
    await new Promise((r) => setTimeout(r, 1100));
  }
  return found.get(place) ?? null;
}

function colourOf(t: Ticket, now: number) {
  if (t.status === "resolved") return COLOURS.fixed;
  if (t.status === "rejected") return COLOURS.closed;
  return t.fields.urgency === "high" || deadlineOf(t, now).overdue ? COLOURS.danger : COLOURS.waiting;
}

/**
 * Every complaint as a pin: red for dangerous or past its deadline, blue for
 * waiting, green for fixed. A number on the pin is how many people reported
 * that spot. Callers' own pins are solid; places only said aloud are hollow.
 */
export function ComplaintMap({ tickets, now, reports, onOpen }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const pins = useRef<LayerGroup | null>(null);
  const fitted = useRef(false);
  const [leaflet, setLeaflet] = useState<typeof import("leaflet") | null>(null);
  const [points, setPoints] = useState<Map<string, Point>>(new Map());
  const [looking, setLooking] = useState(0);

  useEffect(() => {
    let gone = false;
    void import("leaflet").then(({ default: L }) => {
      if (gone || !box.current) return;
      map.current = L.map(box.current).setView([INDIA.lat, INDIA.lng], 5);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" }).addTo(map.current);
      pins.current = L.layerGroup().addTo(map.current);
      setLeaflet(L);
    });
    return () => {
      gone = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  // Where each complaint is: the caller's pin, or the place they said.
  const places = tickets.map((t) => {
    const geo = (t.fields as unknown as { geo?: Geo }).geo;
    const said = [t.fields.location, t.fields.city].filter(Boolean).join(", ");
    return { t, geo, said };
  });
  const key = places.map((p) => `${p.t.id}:${p.geo ? `${p.geo.lat},${p.geo.lng}` : p.said}`).join("|");
  useEffect(() => {
    let gone = false;
    void (async () => {
      const next = new Map<string, Point>();
      for (const { t, geo } of places) if (geo) next.set(t.id, { lat: geo.lat, lng: geo.lng, rough: false });
      setPoints(new Map(next));
      const toFind = places.filter((p) => !p.geo && p.said);
      setLooking(toFind.filter((p) => !found.has(p.said)).length);
      for (const { t, said } of toFind) {
        // The exact spot first, then just the city.
        const at = (await lookUp(said)) ?? (t.fields.city ? await lookUp(t.fields.city) : null);
        if (gone) return;
        if (at) next.set(t.id, { ...at, rough: true });
        setPoints(new Map(next));
        setLooking((n) => Math.max(0, n - 1));
      }
      setLooking(0);
    })();
    return () => {
      gone = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` stands for `places`
  }, [key]);

  // Draw the pins again only when something on them changed, so an open popup isn't closed by the 5-second refresh.
  const look = tickets.map((t) => `${t.id}:${colourOf(t, now)}:${reports(t)}:${points.has(t.id)}`).join("|");
  useEffect(() => {
    const L = leaflet;
    if (!L || !map.current || !pins.current) return;
    pins.current.clearLayers();
    const bounds: [number, number][] = [];
    for (const t of tickets) {
      const at = points.get(t.id);
      if (!at) continue;
      bounds.push([at.lat, at.lng]);
      const n = reports(t);
      const colour = colourOf(t, now);
      const size = n > 1 ? 34 : 26;
      const icon = L.divIcon({
        className: "",
        html: `<div style="width:${size}px;height:${size}px;border-radius:50%;display:grid;place-items:center;font:600 14px/1 system-ui;color:${at.rough ? colour : "#fff"};background:${at.rough ? "#fff" : colour};border:3px solid ${at.rough ? colour : "#fff"};box-shadow:0 1px 4px rgb(0 0 0/.35)">${n > 1 ? n : ""}</div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      L.marker([at.lat, at.lng], { icon, keyboard: true, title: t.fields.description ?? t.reference })
        .bindPopup(() => popup(t, now, n, at.rough, onOpen))
        .addTo(pins.current);
    }
    if (bounds.length && !fitted.current) {
      fitted.current = true;
      map.current.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `look` stands for what the pins show
  }, [leaflet, look]);

  const missing = tickets.length - points.size;
  return (
    <section aria-label="Map of complaints" className="flex flex-col gap-2">
      <div ref={box} className="h-[min(36rem,65dvh)] w-full rounded-lg bg-line" />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-muted">
        <Key colour={COLOURS.danger}>Dangerous or past deadline</Key>
        <Key colour={COLOURS.waiting}>Waiting</Key>
        <Key colour={COLOURS.fixed}>Fixed</Key>
        <Key colour={COLOURS.waiting} hollow>
          Place from what was said
        </Key>
        <span>Number: people who reported the spot</span>
      </div>
      {(looking > 0 || missing > 0) && (
        <p className="text-sm text-muted">
          {looking > 0 ? `Finding ${looking} places on the map…` : `${missing} ${missing === 1 ? "complaint has" : "complaints have"} no place the map could find. They're in the list`}
        </p>
      )}
    </section>
  );
}

function Key({ colour, hollow, children }: { colour: string; hollow?: boolean; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <span aria-hidden className="size-3.5 rounded-full border-2" style={{ borderColor: colour, background: hollow ? "#fff" : colour }} />
      {children}
    </span>
  );
}

/** Built from text nodes: what callers said is never read as markup. */
function popup(t: Ticket, now: number, n: number, rough: boolean, onOpen: (t: Ticket) => void) {
  const el = document.createElement("div");
  el.style.cssText = "display:flex;flex-direction:column;gap:4px;max-width:240px;font:14px/1.4 var(--font-sans)";
  const line = (text: string, css = "") => {
    const p = document.createElement("span");
    p.textContent = text;
    p.style.cssText = css;
    el.append(p);
  };
  line(`${categoryOf(t.fields.category).en} · ${t.reference}`, "color:#5d5b54");
  line(t.fields.summary_en || t.fields.description || "", "font-weight:600");
  line([t.fields.location, t.fields.city].filter(Boolean).join(", ") + (rough ? " (approximate)" : ""), "color:#5d5b54");
  const due = deadlineLine(t, now);
  if (due) line(due.text, `font-weight:600;color:${due.tone === "danger" ? COLOURS.danger : due.tone === "done" ? COLOURS.fixed : "#5d5b54"}`);
  if (n > 1) line(`${n} people reported this spot`, `color:${COLOURS.waiting};font-weight:600`);
  const open = document.createElement("button");
  open.textContent = "Open in the list";
  open.style.cssText = "margin-top:4px;min-height:36px;border-radius:8px;background:#1b1a17;color:#fff;font-weight:600";
  open.onclick = () => onOpen(t);
  el.append(open);
  return el;
}
