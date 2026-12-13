import type { Ticket } from "./api";
import { categoryOf } from "./categories";

/**
 * How long each kind of problem should take to fix, counted from when it was
 * filed. These are Sunwai's starting targets; a city would set its own.
 * Anything the caller said is dangerous gets the shortest one, whatever it is.
 */
export const TARGET_HOURS: Record<string, number> = {
  water: 24,
  electricity: 24,
  garbage: 48,
  drainage: 48,
  streetlight: 48,
  roads: 72,
  other: 72,
};
export const DANGER_HOURS = 4;

const HOUR = 60 * 60_000;

export interface Deadline {
  hours: number;
  dueAt: number;
  /** Still waiting and past the deadline. */
  overdue: boolean;
  /** For a fixed complaint: whether it was fixed by the deadline. */
  fixedOnTime: boolean | null;
  /** Why this many hours, for the details. */
  reason: string;
}

export function deadlineOf(t: Ticket, now: number): Deadline {
  const danger = t.fields.urgency === "high";
  const hours = danger ? DANGER_HOURS : (TARGET_HOURS[t.fields.category ?? "other"] ?? TARGET_HOURS.other);
  const dueAt = new Date(t.createdAt).getTime() + hours * HOUR;
  const waiting = t.status === "open" || t.status === "in_progress";
  const fixedAt = t.status === "resolved" ? t.events.findLast((e) => e.kind === "status" && e.status === "resolved")?.createdAt : undefined;
  return {
    hours,
    dueAt,
    overdue: waiting && now > dueAt,
    fixedOnTime: fixedAt ? new Date(fixedAt).getTime() <= dueAt : null,
    reason: danger ? "dangerous problems" : `${categoryOf(t.fields.category).en.toLowerCase()} problems`,
  };
}

/** "5 h", "2 days": short enough for the list. */
export function span(ms: number): string {
  const hours = Math.max(0, ms) / HOUR;
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${Math.round(hours)} h`;
  const days = Math.round(hours / 24);
  return `${days} days`;
}

/** What the list shows under the status. */
export function deadlineLine(t: Ticket, now: number): { text: string; tone: "danger" | "done" | "muted" } | null {
  const d = deadlineOf(t, now);
  if (d.fixedOnTime === true) return { text: "Fixed on time", tone: "done" };
  if (d.fixedOnTime === false) return { text: "Fixed late", tone: "muted" };
  if (t.status !== "open" && t.status !== "in_progress") return null;
  if (d.overdue) return { text: `Overdue ${span(now - d.dueAt)}`, tone: "danger" };
  return { text: `Due in ${span(d.dueAt - now)}`, tone: "muted" };
}
