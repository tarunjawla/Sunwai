"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { api, ApiError, savePasscode, type Ticket, type TicketStatus } from "@/lib/api";

const STATUSES: TicketStatus[] = ["open", "in_progress", "resolved", "rejected"];

export default function DashboardPage() {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [locked, setLocked] = useState(false);
  const [notify, setNotify] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const showError = useCallback((err: unknown) => {
    setMessage(err instanceof Error ? err.message : "Something went wrong");
    if (err instanceof ApiError && err.status === 401) {
      setTickets(null);
      setLocked(true);
    }
  }, []);

  const load = useCallback(() => api.tickets().then(setTickets).catch(showError), [showError]);

  // Poll so new voice complaints show up without a refresh.
  useEffect(() => {
    if (locked) return;
    const first = setTimeout(load, 0);
    const id = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load, locked]);

  function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    savePasscode(String(new FormData(e.currentTarget).get("passcode")).trim());
    setMessage(null);
    setLocked(false);
  }

  async function changeStatus(t: Ticket, status: TicketStatus) {
    try {
      const { notification: n } = await api.updateStatus(t.id, status, notify);
      setMessage(
        n ? `${t.reference}: ${n.channel} ${n.ok ? "sent" : "failed"}${n.ok ? "" : ` (${n.detail})`}` : `${t.reference} → ${status}`,
      );
      void load();
    } catch (err) {
      showError(err);
    }
  }

  async function resend(t: Ticket) {
    try {
      const { notification: n } = await api.resendMessage(t.id);
      setMessage(`${t.reference}: message ${n?.ok ? "sent" : `failed (${n?.detail ?? "no phone number"})`}`);
      void load();
    } catch (err) {
      showError(err);
    }
  }

  if (!tickets) {
    return (
      <main className="mx-auto w-full max-w-sm px-4 py-16">
        <h1 className="mb-4 text-2xl font-bold">Complaints dashboard</h1>
        {message && <p role="alert" className="mb-4 text-sm">{message}</p>}
        {locked ? (
          <form onSubmit={signIn} className="flex gap-2">
            <input
              name="passcode"
              type="password"
              required
              autoFocus
              aria-label="Passcode"
              placeholder="Passcode"
              className="min-w-0 flex-1 rounded border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700"
            />
            <button className="rounded bg-indigo-600 px-4 py-2 text-white">Open</button>
          </form>
        ) : (
          !message && <p className="text-sm text-neutral-500">Loading…</p>
        )}
        <Link href="/" className="mt-6 inline-block text-sm text-indigo-600 underline">
          ← Voice app
        </Link>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-4 py-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold">Complaints dashboard</h1>
        <Link href="/" className="text-sm text-indigo-600 underline">
          ← Voice app
        </Link>
      </header>

      <label className="mb-4 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        Send SMS to the citizen when status changes (about ₹7 per SMS)
      </label>
      {message && <p className="mb-4 rounded bg-neutral-100 p-2 text-sm dark:bg-neutral-800">{message}</p>}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-neutral-300 text-neutral-500 dark:border-neutral-700">
            <tr>
              <th className="py-2 pr-3">Ref</th>
              <th className="pr-3">Category</th>
              <th className="pr-3">Details</th>
              <th className="pr-3">Location</th>
              <th className="pr-3">Urgency</th>
              <th className="pr-3">Phone</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => (
              <tr key={t.id} className="border-b border-neutral-100 align-top dark:border-neutral-800">
                <td className="py-2 pr-3 font-mono">{t.reference}</td>
                <td className="pr-3">{t.fields.category}</td>
                <td className="pr-3">{t.fields.description}</td>
                <td className="pr-3">
                  {[t.fields.location, t.fields.city, t.fields.pincode].filter(Boolean).join(", ")}
                </td>
                <td className={`pr-3 ${t.fields.urgency === "high" ? "font-semibold text-red-600" : ""}`}>
                  {t.fields.urgency}
                </td>
                <td className="pr-3 font-mono">{t.phone}</td>
                <td>
                  <select
                    value={t.status}
                    onChange={(e) => void changeStatus(t, e.target.value as TicketStatus)}
                    className="rounded border border-neutral-300 bg-transparent px-1 py-0.5 dark:border-neutral-700"
                  >
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s.replace("_", " ")}
                      </option>
                    ))}
                  </select>
                  {t.events.findLast((e) => e.kind === "message")?.ok === false && (
                    <p className="mt-1 text-red-600">
                      Message not sent{" "}
                      <button onClick={() => void resend(t)} className="underline">
                        Send again
                      </button>
                    </p>
                  )}
                </td>
              </tr>
            ))}
            {tickets.length === 0 && (
              <tr>
                <td colSpan={7} className="py-8 text-center text-neutral-500">
                  No complaints yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </main>
  );
}
