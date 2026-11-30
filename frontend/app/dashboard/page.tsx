"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, type Ticket, type TicketStatus } from "@/lib/api";

const STATUSES: TicketStatus[] = ["open", "in_progress", "resolved", "rejected"];

export default function DashboardPage() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [notify, setNotify] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api
        .tickets()
        .then(setTickets)
        .catch((err: unknown) => setMessage(err instanceof Error ? err.message : "Could not load tickets")),
    [],
  );

  // Poll so new voice complaints show up without a refresh.
  useEffect(() => {
    const first = setTimeout(load, 0);
    const id = setInterval(load, 5000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [load]);

  async function changeStatus(t: Ticket, status: TicketStatus) {
    const res = await api.updateStatus(t.id, status, notify);
    const n = res.notification;
    setMessage(
      n ? `${t.reference}: ${n.channel} ${n.ok ? "sent" : "failed"}${n.ok ? "" : ` (${n.detail})`}` : `${t.reference} → ${status}`,
    );
    void load();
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
        Send SMS to the citizen when status changes (₹5 per SMS)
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
                <td className="pr-3">{t.fields.location}</td>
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
