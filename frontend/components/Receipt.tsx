import { Camera, Landmark, LocateFixed, MapPin, Pencil, Phone, TriangleAlert, type LucideIcon } from "lucide-react";
import type { Answer, PhotoCheck } from "@/lib/api";
import type { Located } from "./AddEvidence";
import { categoryOf } from "@/lib/categories";
import type { Say } from "@/lib/language";

export type Fixable = "problem" | "place" | "phone";

interface ReceiptProps {
  answer: Answer;
  say: Say;
  /** While it can still change: tapping a detail asks to change it. */
  onFix?: (what: Fixable) => void;
  /** A photo the caller added, as a local URL. */
  photo?: string | null;
  /** What the AI saw in the photo. */
  check?: PhotoCheck | null;
  /** Where the caller placed the problem: GPS or a map pin, with the map's address. */
  located?: Located | null;
}

/** The complaint as a paper receipt: it fills in as the person talks, and is stamped when filed. */
export function Receipt({ answer, say, onFix, photo, check, located }: ReceiptProps) {
  const { fields: f, ticket, department } = answer;
  const category = categoryOf(f.category);
  const place = [f.city, f.pincode].filter(Boolean).join(" ");

  return (
    <section aria-label={say("आपकी शिकायत", "Your complaint")} className="drop-shadow-[0_1px_1px_rgb(0_0_0/0.14)]">
      <div className="torn-edge relative bg-receipt px-4 pt-3 pb-5">
        {ticket && (
          <div className="border-b border-dashed border-line pb-3">
            <p className="text-sm text-muted">{say("शिकायत नंबर", "Complaint number")}</p>
            <p className="text-3xl leading-tight font-semibold tabular-nums">{ticket.reference}</p>
          </div>
        )}
        <Row icon={category.icon} label={say("समस्या", "Problem")} onFix={onFix && (() => onFix("problem"))} say={say}>
          {f.description}
        </Row>
        <Row icon={MapPin} label={say("जगह", "Place")} onFix={onFix && (() => onFix("place"))} say={say}>
          {(f.location || place) && (
            <>
              {f.location}
              {f.location && place && <br />}
              {place}
            </>
          )}
          {located && (f.location || place) && (
            <span className="mt-0.5 flex items-start gap-1 text-sm text-muted">
              <LocateFixed aria-hidden size={14} strokeWidth={1.75} className="mt-0.5 shrink-0" />
              <span>
                {located.source === "map" ? say("नक्शे पर पिन लगा", "Pinned on the map") : say("फ़ोन की जगह जुड़ गई", "Phone's location added")}
                {located.address && [located.address.road, located.address.area, located.address.postcode].some(Boolean) &&
                  `: ${[located.address.road, located.address.area, located.address.postcode].filter(Boolean).join(", ")}`}
              </span>
            </span>
          )}
        </Row>
        <Row icon={Phone} label={say("मोबाइल नंबर", "Mobile number")} onFix={onFix && (() => onFix("phone"))} say={say}>
          {f.phone && <span className="tabular-nums">{f.phone.replace(/^(\d{5})(\d{5})$/, "$1 $2")}</span>}
        </Row>
        {department && department.key !== "undecided" && (
          <Row icon={Landmark} label={say("विभाग", "Department")}>
            {say(department.hi, department.en)}
          </Row>
        )}
        {photo && (
          <div className="flex gap-3 border-b border-dashed border-line py-2">
            <Camera aria-hidden size={20} strokeWidth={1.75} className="mt-0.5 shrink-0" />
            {/* eslint-disable-next-line @next/next/no-img-element -- a local photo, not a page asset */}
            <img src={photo} alt={say("आपकी खींची फ़ोटो", "Your photo")} className="h-24 w-auto max-w-full rounded-md object-cover short:h-14" />
          </div>
        )}
        {check?.matches === "no" && (check.note_hi || check.note_en) && (
          <p role="alert" className="mt-2 rounded-md bg-turn/30 px-3 py-2 text-base leading-snug">
            {say(check.note_hi || check.note_en, check.note_en || check.note_hi)}
          </p>
        )}
        {check?.danger && check.hazards.length > 0 && (
          <p className="mt-2 text-sm text-danger">
            {say("फ़ोटो में ख़तरा दिखा", "Danger seen in the photo")}: <span lang="en">{check.hazards.join(", ")}</span>
          </p>
        )}
        {f.urgency === "high" && (
          <p className="flex items-center gap-3 pt-2 font-medium text-danger">
            <TriangleAlert aria-hidden size={20} strokeWidth={1.75} className="shrink-0" />
            {say("लोगों को ख़तरा है", "Dangerous for people")}
          </p>
        )}
        {ticket && (
          <p className="absolute top-3 right-4 animate-stamp rounded-md border-[3px] border-stamp bg-receipt/85 px-3 py-1 text-center text-2xl leading-none font-semibold text-stamp max-[360px]:right-2 max-[360px]:px-2 max-[360px]:text-xl">
            {say("दर्ज", "Filed")}
            <span className="mt-1 block text-xs font-medium tabular-nums">
              {new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}
            </span>
          </p>
        )}
      </div>
    </section>
  );
}

interface RowProps {
  icon: LucideIcon;
  label: string;
  children: React.ReactNode;
  onFix?: () => void;
  say?: Say;
}

function Row({ icon: Icon, label, children, onFix, say }: RowProps) {
  const text = (
    <p className="min-w-0 flex-1 animate-written text-base leading-snug break-words">
      <span className="sr-only">{label}: </span>
      {children}
    </p>
  );
  if (children && onFix && say) {
    return (
      <button
        type="button"
        onClick={onFix}
        aria-label={`${say("बदलें", "Change")}: ${label}`}
        className="-mx-2 flex w-[calc(100%+1rem)] gap-3 rounded-md border-b border-dashed border-line px-2 py-2 text-left last-of-type:border-0 hover:bg-ink/5"
      >
        <Icon aria-hidden size={20} strokeWidth={1.75} className="mt-0.5 shrink-0" />
        {text}
        <Pencil aria-hidden size={16} strokeWidth={1.75} className="mt-1 shrink-0 text-muted" />
      </button>
    );
  }
  return (
    <div className="flex gap-3 border-b border-dashed border-line py-2 last-of-type:border-0">
      <Icon aria-hidden size={20} strokeWidth={1.75} className={`mt-0.5 shrink-0 ${children ? "text-ink" : "text-line"}`} />
      {children ? text : <p className="text-base leading-snug text-muted">{label}</p>}
    </div>
  );
}
