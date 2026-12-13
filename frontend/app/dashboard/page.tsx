"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Camera, ChevronDown, Clock, Landmark, List, LocateFixed, Map as MapIcon, MapPin, Phone, Search, Users } from "lucide-react";
import dynamic from "next/dynamic";
import { Logo } from "@/components/Logo";
import { api, ApiError, savePasscode, type Geo, type PhotoCheck, type Ticket, type TicketEvent, type TicketStatus } from "@/lib/api";
import { categoryOf } from "@/lib/categories";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import { DEPARTMENTS, DEPARTMENT_KEYS, type DepartmentKey } from "@/lib/departments";
import { deadlineLine, deadlineOf } from "@/lib/deadlines";
import { scriptOf, spokenName } from "@/lib/language";

// The map library only downloads when the map is opened.
const ComplaintMap = dynamic(() => import("@/components/ComplaintMap").then((m) => m.ComplaintMap), { ssr: false });

const STATUS: Record<TicketStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  resolved: "Fixed",
  rejected: "Closed",
};
const STATUSES = Object.keys(STATUS) as TicketStatus[];
const WEEK_MS = 7 * 24 * 60 * 60_000;

const isWaiting = (t: Ticket) => t.status === "open" || t.status === "in_progress";
const isDangerous = (t: Ticket) => t.fields.urgency === "high" && isWaiting(t);
const fixedThisWeek = (t: Ticket, now: number) =>
  t.status === "resolved" &&
  now - new Date(t.events.findLast((e) => e.status === "resolved" && e.kind === "status")?.createdAt ?? t.createdAt).getTime() < WEEK_MS;

type View = "danger" | "overdue" | "open" | "in_progress" | "fixed" | "all";

export default function DashboardPage() {
  const [tickets, setTickets] = useState<Ticket[] | null>(null);
  const [updatedAt, setUpdatedAt] = useState(0);
  const [stale, setStale] = useState(false);
  const [locked, setLocked] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const showError = useCallback((err: unknown) => {
    setMessage(err instanceof Error ? err.message : "Something went wrong");
    if (err instanceof ApiError && err.status === 401) {
      setTickets(null);
      setLocked(true);
    }
  }, []);

  const load = useCallback(async () => {
    try {
      setTickets(await api.tickets());
      setUpdatedAt(Date.now());
      setStale(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) showError(err);
      else setStale(true); // keep showing the last list while it can't be refreshed
    }
  }, [showError]);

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

  if (!tickets) {
    return (
      <SignIn
        locked={locked}
        message={message ?? (stale ? "Can't reach the server. Trying again" : null)}
        onPasscode={(passcode) => {
          savePasscode(passcode);
          setMessage(null);
          setLocked(false);
        }}
      />
    );
  }
  return (
    <Complaints tickets={tickets} updatedAt={updatedAt} stale={stale} message={message} setMessage={setMessage} showError={showError} reload={load} />
  );
}

function SignIn({ locked, message, onPasscode }: { locked: boolean; message: string | null; onPasscode: (passcode: string) => void }) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onPasscode(String(new FormData(e.currentTarget).get("passcode")).trim());
  }
  return (
    <main lang="en" className="mx-auto flex w-full max-w-sm flex-col gap-4 px-4 py-20">
      <h1 className="flex items-center gap-3 text-3xl font-semibold">
        <Logo className="h-8 w-auto shrink-0" />
        Complaints
      </h1>
      {message && <p role="alert">{message}</p>}
      {locked ? (
        <form onSubmit={submit} className="flex gap-2">
          <input
            name="passcode"
            type="password"
            required
            autoFocus
            aria-label="Passcode"
            placeholder="Passcode"
            className="min-h-12 min-w-0 flex-1 rounded-lg border border-ink bg-receipt px-3 placeholder:text-muted"
          />
          <button className="min-h-12 rounded-lg bg-ink px-5 font-medium text-white">Open</button>
        </form>
      ) : (
        !message && <p className="text-muted">Loading complaints</p>
      )}
      <Link href="/" className="mt-4 flex min-h-11 items-center self-start text-sm text-muted underline underline-offset-4">
        File a complaint by voice
      </Link>
    </main>
  );
}

interface ComplaintsProps {
  tickets: Ticket[];
  updatedAt: number;
  stale: boolean;
  message: string | null;
  setMessage: (message: string | null) => void;
  showError: (err: unknown) => void;
  reload: () => Promise<void>;
}

function Complaints({ tickets, updatedAt: now, stale, message, setMessage, showError, reload }: ComplaintsProps) {
  const [view, setView] = useState<View>("all");
  const [city, setCity] = useState("");
  const [department, setDepartment] = useState<DepartmentKey | "">("");
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [layout, setLayout] = useState<"list" | "map">("list");
  // On by default: a citizen who hears nothing back assumes nobody read it.
  const [notify, setNotify] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);

  const inView: Record<View, (t: Ticket) => boolean> = {
    danger: isDangerous,
    overdue: (t) => deadlineOf(t, now).overdue,
    open: (t) => t.status === "open",
    in_progress: (t) => t.status === "in_progress",
    fixed: (t) => fixedThisWeek(t, now),
    all: () => true,
  };
  const cities = [...new Set(tickets.map((t) => t.fields.city).filter((c): c is string => Boolean(c)))].sort();
  const departments = DEPARTMENT_KEYS.filter((key) => tickets.some((t) => t.department.key === key));
  const inScope = tickets.filter((t) => (!city || t.fields.city === city) && (!department || t.department.key === department));
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const matching = inScope.filter((t) => {
    const text = [t.reference, t.phone, ...Object.values(t.fields).filter((v) => typeof v === "string"), categoryOf(t.fields.category).hi, t.department.hi, t.department.en].join(" ").toLowerCase();
    return inView[view](t) && words.every((w) => text.includes(w));
  });
  // Reports of the same spot show as one, under the first, with how many people made them.
  const spot = new Map<string, Ticket[]>();
  for (const t of tickets) spot.set(firstOf(t), [...(spot.get(firstOf(t)) ?? []), t]);
  const listed = new Set(matching.map((t) => t.reference));
  // Dangerous first, then past their deadline, then spots many people reported.
  const priority = (t: Ticket) => (isDangerous(t) ? 0 : deadlineOf(t, now).overdue ? 1 : (spot.get(firstOf(t))?.length ?? 1) >= 3 ? 2 : 3);
  const shown = matching
    .filter((t) => firstOf(t) === t.reference || !listed.has(firstOf(t)))
    .map((t, i) => [t, i] as const)
    .sort(([a, i], [b, j]) => priority(a) - priority(b) || i - j)
    .map(([t]) => t);

  /** One change at a time per complaint, and the result is always said. */
  async function act(t: Ticket, work: () => Promise<string>) {
    setSaving(t.id);
    setMessage(null);
    try {
      setMessage(`${t.reference}: ${await work()}`);
      await reload();
    } catch (err) {
      showError(err);
    } finally {
      setSaving(null);
    }
  }
  const changeStatus = (t: Ticket, status: TicketStatus) =>
    act(t, async () => {
      const { notification: n } = await api.updateStatus(t.id, status, notify);
      return `now ${STATUS[status].toLowerCase()}${n ? (n.ok ? ", citizen told by message" : ", but the message wasn't sent") : ""}`;
    });
  const changeDepartment = (t: Ticket, key: DepartmentKey) =>
    act(t, async () => `department is now ${(await api.changeDepartment(t.id, key)).department.en}`);
  const addProof = (t: Ticket, photo: File) =>
    act(t, async () => {
      await api.addProof(t.id, await shrinkPhoto(photo));
      return "photo of the fix added";
    });
  const resend = (t: Ticket) =>
    act(t, async () => ((await api.resendMessage(t.id)).notification?.ok ? "message sent" : "the message still wasn't sent"));

  const counts: [View, string][] = [
    ["danger", "Dangerous, waiting"],
    ["overdue", "Past deadline"],
    ["open", "Open"],
    ["in_progress", "In progress"],
    ["fixed", "Fixed this week"],
    ["all", "All"],
  ];

  return (
    <main lang="en" className="mx-auto flex w-full max-w-5xl flex-col gap-5 px-4 py-5 md:px-6 md:py-8">
      <header className="flex items-center justify-between gap-4">
        <h1 className="flex items-center gap-3 text-3xl font-semibold">
          <Logo className="h-8 w-auto shrink-0" />
          Complaints
        </h1>
        <Link href="/" className="flex min-h-11 items-center text-sm text-muted underline underline-offset-4">
          Voice app
        </Link>
      </header>

      <div role="group" aria-label="Filter by status" className="grid grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-3 lg:grid-cols-6">
        {counts.map(([key, label]) => {
          const count = inScope.filter(inView[key]).length;
          return (
            <button
              key={key}
              aria-pressed={view === key}
              onClick={() => setView(key)}
              className={`rounded-lg px-3 py-2 text-left hover:bg-ink/5 ${view === key ? "bg-receipt ring-1 ring-ink" : ""} ${key === "all" ? "max-sm:hidden" : ""}`}
            >
              <span className={`block text-3xl leading-tight font-semibold tabular-nums ${(key === "danger" || key === "overdue") && count ? "text-danger" : ""}`}>{count}</span>
              <span className="text-sm text-muted">{label}</span>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <span className="sr-only">Search complaints</span>
          <Search aria-hidden size={18} strokeWidth={1.75} className="absolute top-1/2 left-3 -translate-y-1/2 text-muted" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search"
            className="min-h-11 w-full rounded-lg border border-line bg-receipt pr-3 pl-10 placeholder:text-muted"
          />
        </label>
        <Select label="City" value={city} onChange={setCity}>
          <option value="">All cities</option>
          {cities.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </Select>
        <Select label="Department" value={department} onChange={(key) => setDepartment(key as DepartmentKey | "")}>
          <option value="">All departments</option>
          {departments.map((key) => (
            <option key={key} value={key}>
              {DEPARTMENTS[key]}
            </option>
          ))}
        </Select>
        <div role="group" aria-label="Show as" className="flex rounded-lg border border-line bg-receipt p-0.5">
          {(
            [
              ["list", "List", List],
              ["map", "Map", MapIcon],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={layout === key}
              onClick={() => setLayout(key)}
              className={`flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium ${layout === key ? "bg-ink text-white" : "hover:bg-ink/5"}`}
            >
              <Icon aria-hidden size={16} strokeWidth={1.75} />
              {label}
            </button>
          ))}
        </div>
        {view !== "all" && (
          <button onClick={() => setView("all")} className="min-h-11 px-2 text-sm underline underline-offset-4 sm:hidden">
            Show all
          </button>
        )}
      </div>

      <div role="status" className="empty:hidden">
        {stale && (
          <p className="font-medium text-danger">
            Can&apos;t reach the server. Showing complaints from {new Date(now).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
          </p>
        )}
        {message && <p className="font-medium">{message}</p>}
      </div>

      {layout === "map" && (
        <ComplaintMap
          tickets={shown}
          now={now}
          reports={(t) => spot.get(firstOf(t))?.length ?? 1}
          onOpen={(t) => {
            setLayout("list");
            setOpenId(t.id);
            requestAnimationFrame(() => document.getElementById(`c-${t.id}`)?.scrollIntoView({ block: "center" }));
          }}
        />
      )}
      <ul className={`flex flex-col gap-1.5 ${layout === "map" ? "hidden" : ""}`}>
        {shown.map((t) => (
          <Complaint
            key={t.id}
            ticket={t}
            now={now}
            open={openId === t.id}
            saving={saving === t.id}
            notify={notify}
            onToggle={() => setOpenId(openId === t.id ? null : t.id)}
            onNotify={setNotify}
            onStatus={(status) => void changeStatus(t, status)}
            onDepartment={(key) => void changeDepartment(t, key)}
            onResend={() => void resend(t)}
            sameSpot={(spot.get(firstOf(t)) ?? [t]).filter((o) => o.id !== t.id).map((o) => o.reference)}
            onProof={(photo) => void addProof(t, photo)}
          />
        ))}
      </ul>
      {shown.length === 0 && layout === "list" && (
        <p className="py-12 text-center text-muted">
          {tickets.length === 0 ? "New complaints appear here as people file them" : "No complaints match. Try another filter or search"}
        </p>
      )}
    </main>
  );
}

/** Details the dashboard reads that aren't plain text. */
interface Extra {
  geo?: Geo;
  photo_check?: PhotoCheck;
  groupOf?: string;
  proofAt?: string;
  reopened?: number;
  /** Recorded with no connection and filed without a read-back. */
  offline?: { heard: string; recordedAt: string | null; phoneWasIn?: string };
}
const extra = (t: Ticket) => t.fields as unknown as Extra;
/** The first report of the same spot, or the complaint itself. */
const firstOf = (t: Ticket) => extra(t).groupOf ?? t.reference;

interface ComplaintProps {
  /** Other complaints about the same spot. */
  sameSpot: string[];
  onProof: (photo: File) => void;
  ticket: Ticket;
  now: number;
  open: boolean;
  saving: boolean;
  notify: boolean;
  onToggle: () => void;
  onNotify: (notify: boolean) => void;
  onStatus: (status: TicketStatus) => void;
  onDepartment: (department: DepartmentKey) => void;
  onResend: () => void;
}

function Complaint({ ticket: t, now, open, saving, notify, onToggle, onNotify, onStatus, onDepartment, onResend, sameSpot, onProof }: ComplaintProps) {
  const { geo, photo_check: check, proofAt, reopened, offline } = extra(t);
  const category = categoryOf(t.fields.category);
  const danger = isDangerous(t);
  const due = deadlineLine(t, now);
  const deadline = deadlineOf(t, now);
  const place = [t.fields.location, t.fields.city].filter(Boolean).join(", ");
  const messageFailed = t.events.findLast((e) => e.kind === "message")?.ok === false;

  return (
    <li id={`c-${t.id}`} className={`border-l-4 bg-receipt ${danger || deadline.overdue ? "border-danger" : "border-line"}`}>
      <button onClick={onToggle} aria-expanded={open} className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-3 px-4 py-3 text-left">
        <category.icon aria-label={category.en} size={20} strokeWidth={1.75} className="mt-0.5" />
        <span>
          <span className={`block leading-snug font-medium ${open ? "" : "line-clamp-2"}`}>{t.fields.description}</span>
          {t.fields.summary_en && scriptOf(t.fields.description ?? "") && (
            <span lang="en" className={`block text-sm leading-snug ${open ? "" : "line-clamp-1"}`}>
              {t.fields.summary_en}
              {/* Tells an official which language to call back in, when it is neither Hindi nor English. */}
              {spokenName(t.language) && <span className="text-muted"> · spoken in {spokenName(t.language)}</span>}
            </span>
          )}
          <span className="flex items-center gap-1.5 text-sm text-muted">
            {place}
            {t.photoUrl && <Camera aria-label="Has a photo" size={14} strokeWidth={1.75} className="shrink-0" />}
          </span>
          <span className={`block text-sm ${t.department.key === "undecided" ? "font-medium text-stamp" : "text-muted"}`}>
            {t.department.key === "undecided" ? "Choose a department" : t.department.en}
          </span>
          {sameSpot.length > 0 && (
            <span className="block text-sm font-medium text-stamp">{sameSpot.length + 1} people reported this spot</span>
          )}
          {Boolean(reopened) && t.status === "open" && <span className="block text-sm font-medium text-danger">Reopened: the citizen says it isn&apos;t fixed</span>}
          {offline && <span className="block text-sm font-medium text-stamp">Filed offline: not read back to the caller{!place && ", no place"}{!t.phone && ", no number"}</span>}
        </span>
        <span className="flex items-start gap-2 text-sm whitespace-nowrap">
          <span className="text-right">
            <span className={`block font-medium ${t.status === "resolved" ? "text-done" : ""}`}>{STATUS[t.status]}</span>
            <span className={`block ${danger ? "text-danger" : "text-muted"}`}>{age(t.createdAt, now)}</span>
            {due && <span className={`block font-medium ${due.tone === "danger" ? "text-danger" : due.tone === "done" ? "text-done" : "text-muted"}`}>{due.text}</span>}
          </span>
          <ChevronDown aria-hidden size={18} strokeWidth={1.75} className={`mt-0.5 text-muted transition-transform duration-150 ${open ? "rotate-180" : ""}`} />
        </span>
      </button>

      {messageFailed && (
        <p className="flex flex-wrap items-center gap-x-3 px-4 pb-2 pl-12 text-sm text-danger">
          The citizen wasn&apos;t told: the last message failed
          <button onClick={onResend} disabled={saving} className="min-h-9 font-medium underline underline-offset-4 disabled:opacity-60">
            Send again
          </button>
        </p>
      )}

      {open && (
        <div className="flex flex-col gap-4 border-t border-dashed border-line px-4 py-4 md:pl-12">
          <dl className="flex flex-wrap gap-x-8 gap-y-2">
            <Detail label="Number">
              <span className="tabular-nums">{t.reference}</span>
            </Detail>
            <Detail label={geo ? "Place, with the caller's map pin" : "Place"} icon={geo ? LocateFixed : MapPin}>
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(geo ? `${geo.lat},${geo.lng}` : [place, t.fields.pincode].filter(Boolean).join(" "))}`}
                target="_blank"
                rel="noreferrer"
                className="-my-2.5 inline-block py-2.5 underline underline-offset-4"
              >
                {[place, t.fields.pincode].filter(Boolean).join(" ")}
              </a>
            </Detail>
            {t.phone && (
              <Detail label="Mobile number" icon={Phone}>
                <a href={`tel:+91${t.phone}`} className="-my-2.5 inline-block py-2.5 tabular-nums underline underline-offset-4">
                  {t.phone.replace(/^(\d{5})(\d{5})$/, "$1 $2")}
                </a>
              </Detail>
            )}
            <Detail label={`Deadline: ${deadline.hours} hours for ${deadline.reason}`} icon={Clock}>
              <span className={`tabular-nums ${deadline.overdue ? "font-medium text-danger" : ""}`}>
                {new Date(deadline.dueAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
              </span>
            </Detail>
            {t.fields.name && (
              <Detail label="Name" icon={Users}>
                {t.fields.name}
              </Detail>
            )}
          </dl>
          {geo?.address && (
            <p className="text-sm text-muted">
              {geo.source === "map" ? "Pin placed by the caller" : "Phone's location"}:{" "}
              {[geo.address.road, geo.address.area, geo.address.ward && `ward ${geo.address.ward}`, geo.address.city, geo.address.postcode].filter(Boolean).join(", ")}
            </p>
          )}
          {offline && (
            <div className="text-sm">
              <p className="text-muted">
                Recorded with no connection{offline.recordedAt ? ` at ${clock(offline.recordedAt)}` : " (when isn't known: the phone's clock was wrong)"}, and filed by the
                phone when it was back online. Nobody read the details back, so check them against the caller&apos;s own words:
              </p>
              <p className="mt-1 text-base">“{offline.heard}”</p>
              {offline.phoneWasIn && (
                <p className="mt-1 text-muted">
                  The phone was in {offline.phoneWasIn} when this was recorded, far from the city the caller named, so its location was not added.
                </p>
              )}
            </div>
          )}
          {sameSpot.length > 0 && <p className="text-sm">Also reported as {sameSpot.join(", ")}. Changing the status changes all of them.</p>}
          {t.photoUrl && <TicketPhoto path={t.photoUrl} />}
          {check && (
            <p className={`text-sm ${check.danger ? "font-medium text-danger" : "text-muted"}`}>
              Photo shows: {check.shows}
              {check.hazards.length > 0 && `. Danger: ${check.hazards.join(", ")}`}
              {check.matches === "no" && ". It doesn't match what was said."}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span aria-hidden className="flex items-center gap-2 text-sm text-muted">
              <Landmark size={16} strokeWidth={1.75} />
              Department
            </span>
            <Select label="Department for this complaint" value={t.department.key} disabled={saving} onChange={(key) => onDepartment(key as DepartmentKey)}>
              {DEPARTMENT_KEYS.map((key) => (
                <option key={key} value={key}>
                  {key === t.department.key ? t.department.en : DEPARTMENTS[key]}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-col gap-2">
            <div role="group" aria-label="Change status" className="flex flex-wrap gap-2">
              {STATUSES.map((s) => (
                <button
                  key={s}
                  aria-pressed={t.status === s}
                  disabled={saving}
                  onClick={() => t.status !== s && onStatus(s)}
                  className={`min-h-11 rounded-lg border border-ink px-4 font-medium disabled:opacity-60 ${t.status === s ? "bg-ink text-white" : "hover:bg-ink/5"}`}
                >
                  {STATUS[s]}
                </button>
              ))}
            </div>
            <label className="flex min-h-11 w-fit cursor-pointer items-center gap-2 text-sm font-medium underline underline-offset-4">
              <Camera aria-hidden size={16} strokeWidth={1.75} />
              {proofAt ? "Replace the photo of the fix" : "Add a photo of the fix"}
              <input
                type="file"
                accept="image/*"
                disabled={saving}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) onProof(file);
                }}
              />
            </label>
            {proofAt && <TicketPhoto key={proofAt} path={`/tickets/${t.id}/proof`} alt="Photo of the fix" />}
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={notify} onChange={(e) => onNotify(e.target.checked)} className="size-5 accent-ink" />
              Tell the citizen by SMS when I change the status (about ₹7 each)
            </label>
          </div>

          <ol className="flex flex-col gap-1 text-sm">
            <HistoryLine at={t.createdAt}>{offline ? "Filed by voice, from a recording kept offline" : "Filed by voice"}</HistoryLine>
            {t.events.map((e) => (
              <HistoryLine key={e.id} at={e.createdAt}>
                {describe(e)}
              </HistoryLine>
            ))}
          </ol>
        </div>
      )}
    </li>
  );
}

interface SelectProps {
  label: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  children: React.ReactNode;
}

function Select({ label, value, disabled, onChange, children }: SelectProps) {
  return (
    <label className="relative">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className="min-h-11 max-w-full appearance-none rounded-lg border border-line bg-receipt pr-9 pl-3 disabled:opacity-60"
      >
        {children}
      </select>
      <ChevronDown aria-hidden size={18} strokeWidth={1.75} className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted" />
    </label>
  );
}

const clock = (at: string) => new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function Detail({ label, icon: Icon, children }: { label: string; icon?: typeof Phone; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="flex items-center gap-2">
        {Icon && <Icon aria-hidden size={16} strokeWidth={1.75} className="shrink-0 text-muted" />}
        {children}
      </dd>
    </div>
  );
}

function HistoryLine({ at, children }: { at: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3">
      <time dateTime={at} className="w-32 shrink-0 text-muted tabular-nums">
        {new Date(at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
      </time>
      {children}
    </li>
  );
}

function describe(e: TicketEvent): string {
  if (e.kind === "status") return `Marked ${STATUS[e.status].toLowerCase()}${e.detail ? ` (${e.detail.toLowerCase()})` : ""}`;
  if (e.kind === "department") return `Department changed to ${e.detail}`;
  if (e.kind === "proof" || e.kind === "citizen") return e.detail ?? "";
  const channel = e.channel === "whatsapp" ? "WhatsApp message" : "SMS";
  return e.ok ? `${channel} sent: ${STATUS[e.status].toLowerCase()}` : `Message not sent${e.detail ? `: ${e.detail.replaceAll('"', "")}` : ""}`;
}

function age(from: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - new Date(from).getTime()) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour" : `${hours} hours`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day" : `${days} days`;
}

/** The caller's photo. It needs the passcode, so it is fetched and shown from memory. */
function TicketPhoto({ path, alt = "Photo the caller took of the problem" }: { path: string; alt?: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let shown: string | null = null;
    api
      .ticketPhoto(path)
      .then((blob) => setUrl((shown = URL.createObjectURL(blob))))
      .catch(() => setFailed(true));
    return () => {
      if (shown) URL.revokeObjectURL(shown);
    };
  }, [path]);
  if (failed) return <p className="text-sm text-muted">The photo couldn&apos;t be loaded.</p>;
  if (!url) return <p className="text-sm text-muted">Loading the photo…</p>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="block w-fit">
      {/* eslint-disable-next-line @next/next/no-img-element -- fetched with the passcode, not a page asset */}
      <img src={url} alt={alt} className="max-h-64 w-auto max-w-full rounded-md" />
    </a>
  );
}
