"use client";

import { useState, type ButtonHTMLAttributes, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUp, Check, Keyboard, Mic, Pencil, RotateCcw, Volume2, X } from "lucide-react";
import { Logo } from "@/components/Logo";
import { AddEvidence, type Located } from "@/components/AddEvidence";
import { KeptOffline } from "@/components/KeptOffline";
import { Receipt, type Fixable } from "@/components/Receipt";
import { api, type Lookup, type PhotoCheck } from "@/lib/api";
import { ShareReceipt } from "@/components/ShareReceipt";
import { VoiceBars } from "@/components/VoiceBars";
import { htmlLang, sayIn, screenLang, type Say } from "@/lib/language";
import { useHoldToTalk } from "@/lib/useHoldToTalk";
import { useConversation, type Phase } from "@/lib/useConversation";
import type { Kept } from "@/lib/offlineQueue";
import { useOfflineQueue } from "@/lib/useOfflineQueue";

const EXAMPLES: [string, string][] = [
  ["“हमारी गली की streetlight तीन दिन से बंद है”", "“The streetlight in our lane has been off for three days”"],
  ["“मंदिर के पास सड़क पर बड़ा गड्ढा है”", "“There's a big pothole near the temple”"],
  ["“मेरी शिकायत SUN-482113 का क्या हुआ?”", "“What happened to my complaint SUN-482113?”"],
];

const FIX: Record<Fixable, [string, string]> = {
  problem: ["समस्या बदलनी है", "I want to change the problem"],
  place: ["जगह बदलनी है", "I want to change the place"],
  phone: ["मोबाइल नंबर बदलना है", "I want to change the mobile number"],
};

export default function TalkPage() {
  // A new complaint spoken with no connection is kept on the phone and sent when there is one.
  const kept = useOfflineQueue();
  const talk = useConversation({ onCantSend: (recording) => void kept.keepRecording(recording) });
  const { phase, last, heard, error } = talk;
  const [typing, setTyping] = useState(false);

  // Hindi first; English once the person speaks English.
  const say = sayIn(screenLang(last?.replyLanguage));
  const myTurn = phase === "listening";
  const filed = last?.stage === "confirmed" && last.ticket;
  const confirming = last?.stage === "confirming" && (phase === "idle" || phase === "listening" || phase === "speaking");
  const hasDetails = last && Object.values(last.fields).some(Boolean);
  const reply = onScreen(talk.reply, last?.stage === "confirming");
  const onTap = filed && phase !== "listening" ? talk.startAgain : () => void talk.onMicTap();
  // Not on a filed receipt: a stray touch there would clear it.
  const hold = useHoldToTalk({ press: talk.onPress, release: talk.onRelease, tap: onTap, enabled: !typing && !(filed && phase !== "listening") });
  // The photo and location belong to one conversation, so a new one starts without them.
  type Extras = { photo: string | null; check: PhotoCheck | null; located: Located | null };
  const [extras, setExtras] = useState<(Extras & { id: string }) | null>(null);
  const mine = extras && extras.id === last?.conversationId ? extras : null;
  const setExtra = (change: Partial<Extras>) =>
    last && setExtras({ id: last.conversationId, photo: mine?.photo ?? null, check: mine?.check ?? null, located: mine?.located ?? null, ...change });
  // Details can be changed by tapping them until the complaint is filed.
  const canFix = !filed && !typing && (last?.stage === "collecting" || last?.stage === "confirming") && phase !== "thinking" && phase !== "opening";
  const lookup = last?.lookup ?? null;
  const started = Boolean(last || heard || error) || phase !== "idle";

  return (
    <div className={`flex min-h-dvh flex-1 flex-col transition-colors duration-200 sideways:grid sideways:grid-cols-[minmax(0,1fr)_17rem] sideways:grid-rows-[auto_1fr] ${myTurn ? "bg-turn" : "bg-paper"}`}>
      <header className="mx-auto flex w-full max-w-4xl items-center gap-1 px-4 pt-3 short:pt-1 sideways:col-span-2">
        <h1 className="mr-auto flex items-center gap-2 text-2xl font-semibold">
          <Logo className="h-7 w-auto shrink-0" />
          <span>
            सुनवाई <span className="text-base font-medium">Sunwai</span>
          </span>
        </h1>
        {talk.canReplay && (
          <IconButton label={say("फिर सुनें", "Hear it again")} onClick={talk.replay}>
            <Volume2 aria-hidden size={22} strokeWidth={1.75} />
          </IconButton>
        )}
        {started && (
          <IconButton label={say("शुरू से", "Start over")} onClick={talk.reset}>
            <RotateCcw aria-hidden size={22} strokeWidth={1.75} />
          </IconButton>
        )}
        <IconButton label={typing ? say("बोलकर बताएँ", "Speak instead") : say("लिखकर बताएँ", "Type instead")} onClick={() => setTyping(!typing)}>
          {typing ? <X aria-hidden size={22} strokeWidth={1.75} /> : <Keyboard aria-hidden size={22} strokeWidth={1.75} />}
        </IconButton>
      </header>

      <main
        className={`mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4 px-4 pt-4 short:gap-3 short:pt-2 sideways:pb-4 ${hasDetails ? "md:grid md:grid-cols-[minmax(0,1fr)_22rem] md:items-start md:gap-10 md:pt-12 short:md:pt-4 sideways:flex" : ""}`}
      >
        {/* During a conversation the receipts shrink to one line, so the question keeps the screen. */}
        {kept.items.length > 0 && started && (
          <p role="status" className="text-sm leading-snug text-muted md:col-span-full">
            {keptInShort(kept.items, say)}
          </p>
        )}
        {kept.items.length > 0 && !started && (
          <div className="flex flex-col gap-3 md:col-span-full">
            {/* Newest first: the one just saved is what the caller is looking for. */}
            {[...kept.items].reverse().map((item) => (
              <KeptOffline
                key={item.id}
                item={item}
                say={say}
                sending={kept.sending}
                onPhone={(phone) => void kept.setPhone(item.id, phone)}
                onPhoto={(file) => kept.addPhoto(item.id, file)}
                onLocate={() => void kept.locate(item.id)}
                onRemove={() => void kept.remove(item.id)}
              />
            ))}
          </div>
        )}
        {(hasDetails || lookup || (last && talk.locationAsk)) && (
          <div className="md:order-last sideways:order-none">
            {lookup && <StatusCard lookup={lookup} say={say} />}
            {hasDetails && (
              <Receipt
                answer={last}
                say={say}
                onFix={canFix ? (what) => talk.sendText(say(...FIX[what])) : undefined}
                photo={mine?.photo}
                check={mine?.check}
                located={mine?.located}
              />
            )}
            {last && last.stage !== "cancelled" && (hasDetails || talk.locationAsk) && (
              <AddEvidence
                conversationId={last.conversationId}
                say={say}
                photoAdded={Boolean(mine?.photo)}
                located={Boolean(mine?.located)}
                spokenPlaces={[
                  [last.fields.location, last.fields.city].filter(Boolean).join(", "),
                  [last.fields.location?.split(",").at(-1)?.trim(), last.fields.city].filter(Boolean).join(", "),
                  last.fields.city ?? "",
                ].filter(Boolean)}
                onPhoto={(photo, check) => setExtra({ photo, check })}
                onLocated={(located) => setExtra({ located })}
                request={talk.locationAsk}
                onVoiceDone={(added) =>
                  talk.sendText(
                    added
                      ? say("मैंने अपनी जगह जोड़ दी है।", "I've added my location.")
                      : say("नक्शा रहने दीजिए, जगह बोलकर बता देते हैं।", "Never mind the map, I'll say the place."),
                  )
                }
              />
            )}
            {filed && <ShareReceipt answer={last} say={say} />}
            {filed && Boolean(filed.others) && (
              <p className="mt-1 px-4 text-base leading-snug font-medium">
                {say(`इसी जगह की ${filed.others! + 1} शिकायतें एक साथ जोड़ी गईं।`, `${filed.others! + 1} reports of this spot are now grouped together.`)}
              </p>
            )}
            {filed && last.fields.phone && (
              <p className="mt-1 px-4 text-base leading-snug text-muted">
                {say("स्थिति बदलने पर आपको इसी नंबर पर SMS आएगा।", "You'll get an SMS on this number when its status changes.")}
              </p>
            )}
          </div>
        )}
        {started ? (
          <div aria-live="polite" className="my-auto flex flex-col gap-4 md:my-0">
            {/* The question stays on screen while it is being answered. */}
            {reply && phase !== "thinking" && (
              <p lang={htmlLang(last?.replyLanguage)} className={`${myTurn && heard ? "text-xl leading-snug short:text-lg" : "text-3xl leading-snug font-medium md:text-4xl md:leading-snug short:text-2xl"}`}>{reply}</p>
            )}
            {heard && (phase === "listening" || phase === "thinking" || !reply || talk.canRetry) && (
              <p className={`text-3xl leading-snug font-medium md:text-4xl md:leading-snug short:text-2xl transition-colors duration-300 ${talk.heardIsDraft ? "text-ink/45" : ""}`}>{heard}</p>
            )}
          </div>
        ) : (
          // A complaint kept offline is the news on this screen: the examples would push it away.
          kept.items.length === 0 && <Welcome />
        )}
      </main>

      <footer className="sticky bottom-0 bg-inherit mx-auto flex w-full max-w-4xl flex-col items-center gap-3 px-4 pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] short:gap-2 short:pt-2 short:pb-[max(0.5rem,env(safe-area-inset-bottom))] sideways:top-0 sideways:bottom-auto sideways:max-h-dvh sideways:self-start">
        {error && <Problem message={error} retry={talk.canRetry ? talk.retry : undefined} />}
        {confirming && !typing && (
          <div className="grid w-full max-w-md grid-cols-2 gap-2 sideways:grid-cols-1">
            <button
              onClick={() => talk.sendText(say("हाँ, सही है", "Yes, that's correct"))}
              className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-ink px-3 text-lg font-medium text-white"
            >
              <Check aria-hidden size={22} strokeWidth={2} />
              {say("हाँ, सही है", "Yes, correct")}
            </button>
            <button
              onClick={() => talk.sendText(say("कुछ बदलना है", "I want to change something"))}
              className="flex min-h-14 items-center justify-center gap-2 rounded-xl border-2 border-ink px-3 text-lg font-medium"
            >
              <Pencil aria-hidden size={20} strokeWidth={1.75} />
              {say("बदलना है", "Change it")}
            </button>
          </div>
        )}
        {typing ? (
          <TypeBox say={say} disabled={phase === "thinking"} onSend={talk.sendText} />
        ) : (
          <TalkButton
            phase={phase}
            level={talk.level}
            confirming={confirming}
            started={started}
            filed={Boolean(filed)}
            say={say}
            phrase={talk.phrase}
            holding={talk.holding}
            loud={talk.loud}
            letGo={hold.letGo}
            button={hold.button}
          />
        )}
        {!started && (
          <Link href="/dashboard" className="flex min-h-11 items-center text-sm text-muted underline underline-offset-4">
            Officials&apos; dashboard
          </Link>
        )}
      </footer>
    </div>
  );
}

/** The receipt already shows the details and number that are read aloud, so the screen leaves them out. */
function onScreen(reply: string, confirming: boolean): string {
  const sentences = reply.split(/(?<=[।.?!])\s+/);
  if (confirming) return sentences.at(-1)!;
  const spelledOut = /(\b\w\s){5}/; // "S U N 4 8 2 1 1 3"
  return sentences.filter((s) => !spelledOut.test(s)).join(" ") || reply;
}

/** Complaints kept offline, in one line. */
function keptInShort(items: Kept[], say: Say): string {
  const waiting = items.filter((item) => !item.filed && !item.failed).length;
  const filed = items.flatMap((item) => item.filed?.reference ?? []).join(", ");
  return [
    waiting > 0 && say(`${waiting} शिकायत इस फ़ोन में सेव है, नेटवर्क आते ही दर्ज होगी`, `${waiting} saved on this phone, to be filed when the signal returns`),
    filed && say(`ऑफ़लाइन सेव की गई शिकायत दर्ज हो गई: ${filed}`, `Filed from what was saved offline: ${filed}`),
  ]
    .filter(Boolean)
    .join(" · ");
}

function Welcome() {
  return (
    <div className="my-auto flex flex-col gap-6 py-6 md:items-center md:text-center short:gap-3 short:py-2">
      <div>
        <p className="text-4xl leading-tight font-semibold md:text-5xl md:leading-tight short:text-3xl">
          सड़क, पानी, बिजली की
          <br />
          शिकायत बोलकर दर्ज करें
        </p>
        <p className="mt-2 text-lg text-muted short:mt-1 short:text-base">Say what&apos;s wrong in your area</p>
      </div>
      <ul className="flex flex-col gap-3 text-lg leading-snug short:gap-2 short:text-base">
        {EXAMPLES.map(([hi, en]) => (
          <li key={en}>
            {hi}
            <span lang="en" className="block text-sm text-muted">
              {en}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface TalkButtonProps {
  phase: Phase;
  level: number;
  confirming: boolean;
  started: boolean;
  filed: boolean;
  say: Say;
  /** Said aloud while the AI works out a reply. */
  phrase: string | null;
  holding: boolean;
  /** The street is drowning the caller's voice (lib/streetNoise.ts). */
  loud: boolean;
  /** Held for the first time on a phone, which can only listen once the finger lifts. */
  letGo: boolean;
  button: ButtonHTMLAttributes<HTMLButtonElement>;
}

function TalkButton({ phase, level, confirming, started, filed, say, phrase, holding, loud, letGo, button }: TalkButtonProps) {
  const listening = phase === "listening";
  const busy = phase === "thinking" || phase === "opening";
  const title = letGo
    ? say("छोड़िए, फिर बोलिए", "Let go, then speak")
    : listening
    ? say("बोलिए, मैं सुन रही हूँ", "Go ahead, I'm listening")
    : phase === "thinking" ? (phrase ?? say("एक second…", "One moment…"))
    : phase === "opening" ? say("माइक चालू हो रहा है…", "Turning the mic on…")
    : phase === "speaking" ? say("बीच में बोलने के लिए दबाएँ", "Tap to interrupt")
    : filed ? say("एक और शिकायत", "File another")
    : say("दबाकर बोलिए", "Tap and speak");
  const hint = letGo
    ? ""
    : listening && holding
    ? loud
      ? say("शोर ज़्यादा है, फ़ोन पास रखें। छोड़ते ही चला जाएगा", "It's loud here, hold the phone close. Sends when you let go")
      : say("छोड़ते ही चला जाएगा", "Sends when you let go")
    : listening && loud
    ? // Calm, and only what to do: holding keeps the turn open through the noise.
      say("शोर ज़्यादा है। फ़ोन पास रखें और बोलते समय बटन दबाए रखें", "It's loud here. Hold the phone close, and keep the button held while you speak")
    : listening
    ? confirming
      ? say("बोलकर भी बता सकते हैं", "Or just say it")
      : say("रुकते ही चला जाएगा। सोचना हो या शोर हो, तो दबाए रखें", "Sends when you pause. Need time, or it's noisy? Hold the button")
    : !started ? "Tap and speak, in your own language" : "";

  return (
    <div className="flex flex-col items-center gap-2 text-center short:gap-1">
      {(listening || busy) && <VoiceBars level={level} waiting={busy} />}
      {/* Stays while held: a phone loses track of a finger whose button disappears. */}
      {(!busy || (holding && phase === "opening")) && (
        <button
          {...button}
          data-talk
          aria-label={listening ? say("हो गया, भेजें", "Done, send it") : title}
          className={`flex touch-none items-center justify-center rounded-full transition-transform duration-100 select-none [-webkit-touch-callout:none] active:scale-95 ${
            listening || holding ? "size-16 bg-ink text-turn" : `${started ? "size-20 short:size-16" : "size-28 short:size-20"} bg-turn text-ink`
          }`}
        >
          {listening && !holding ? <ArrowUp aria-hidden size={28} strokeWidth={2} /> : <Mic aria-hidden size={holding ? 28 : started ? 32 : 44} strokeWidth={1.75} />}
        </button>
      )}
      <p className="text-xl font-semibold" role="status">
        {title}
      </p>
      {hint && (
        <p className={`text-base ${listening ? "" : "text-muted"}`}>
          {hint}
          {!started && <span className="hidden [@media(hover:hover)]:inline">. Or hold Space</span>}
        </p>
      )}
    </div>
  );
}

function TypeBox({ say, disabled, onSend }: { say: Say; disabled: boolean; onSend: (text: string) => void }) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const text = String(new FormData(form).get("text")).trim();
    if (!text || disabled) return;
    onSend(text);
    form.reset();
  }
  return (
    <form onSubmit={submit} className="flex w-full max-w-xl gap-2">
      <input
        name="text"
        autoFocus
        autoComplete="off"
        aria-label={say("अपनी बात लिखें", "Type your message")}
        placeholder={say("यहाँ लिखें", "Type here")}
        className="min-h-14 min-w-0 flex-1 rounded-xl border-2 border-ink bg-receipt px-4 text-lg placeholder:text-muted"
      />
      <button aria-label={say("भेजें", "Send")} className="flex size-14 shrink-0 items-center justify-center rounded-xl bg-ink text-white">
        <ArrowUp aria-hidden size={24} strokeWidth={2} />
      </button>
    </form>
  );
}

/** Messages come as "Hindi · English"; both are shown, as the person may read either. */
function Problem({ message, retry }: { message: string; retry?: () => void }) {
  const [first, second] = message.split(" · ");
  return (
    <div role="alert" className="flex w-full max-w-md flex-col items-center gap-2 rounded-xl border-2 border-danger bg-receipt p-4 text-center">
      <p className="text-lg leading-snug font-medium">{first}</p>
      {second && <p className="text-base leading-snug text-muted">{second}</p>}
      {retry && (
        <button onClick={retry} className="mt-1 min-h-12 rounded-xl bg-ink px-6 text-lg font-medium text-white">
          फिर भेजें <span className="text-base">Send again</span>
        </button>
      )}
    </div>
  );
}

const STATUS: Record<Lookup["status"], [string, string]> = {
  open: ["अभी काम शुरू नहीं हुआ", "Not picked up yet"],
  in_progress: ["काम चल रहा है", "Being worked on"],
  resolved: ["हल हो गई", "Resolved"],
  rejected: ["बंद कर दी गई", "Closed"],
};

/** What was found for "what happened to my complaint?": only what is safe to show anyone. */
function StatusCard({ lookup, say }: { lookup: Lookup; say: Say }) {
  const filed = new Date(lookup.filedAt).toLocaleDateString(say("hi-IN", "en-IN"), { day: "numeric", month: "long" });
  return (
    <section aria-label={say("शिकायत की स्थिति", "Complaint status")} className="mb-4 rounded-lg border-2 border-ink bg-receipt px-4 py-3">
      <p className="text-sm text-muted">{say("शिकायत नंबर", "Complaint number")}</p>
      <p className="text-3xl leading-tight font-semibold tabular-nums">{lookup.reference}</p>
      <p className={`mt-2 text-xl font-semibold ${lookup.status === "resolved" ? "text-done" : ""}`}>{say(...STATUS[lookup.status])}</p>
      <p className="mt-1 text-base text-muted">
        {say(`${filed} को दर्ज`, `Filed on ${filed}`)}
        {lookup.department.key !== "undecided" && ` · ${say(lookup.department.hi, lookup.department.en)}`}
      </p>
      {lookup.proof && (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- served by the API, not a page asset */}
          <img src={api.proofUrl(lookup.reference)} alt={say("ठीक होने की फ़ोटो", "Photo of the fix")} className="mt-3 h-32 w-auto max-w-full rounded-md object-cover" />
          <p className="mt-1 text-sm text-muted">{say("अधिकारियों की लगाई ठीक होने की फ़ोटो", "Photo of the fix, from the officials")}</p>
        </>
      )}
      {lookup.status === "resolved" && (
        <p className="mt-2 text-base font-medium">{say("ठीक नहीं हुआ? बोलिए \"नहीं हुआ\"", "Not fixed? Say \"not fixed\"")}</p>
      )}
      {lookup.count > 1 && (
        <p className="mt-1 text-sm text-muted">{say(`इस नंबर से कुल ${lookup.count} शिकायतें, ये सबसे नई है`, `${lookup.count} complaints from this number; this is the newest`)}</p>
      )}
    </section>
  );
}

function IconButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} title={label} className="flex size-11 items-center justify-center rounded-full hover:bg-ink/8">
      {children}
    </button>
  );
}
