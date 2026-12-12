import { Landmark, MapPin, Phone, TriangleAlert, type LucideIcon } from "lucide-react";
import type { Answer } from "@/lib/api";
import { categoryOf } from "@/lib/categories";
import type { Say } from "@/lib/language";

/** The complaint as a paper receipt: it fills in as the person talks, and is stamped when filed. */
export function Receipt({ answer, say }: { answer: Answer; say: Say }) {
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
        <Row icon={category.icon} label={say("समस्या", "Problem")}>
          {f.description}
        </Row>
        <Row icon={MapPin} label={say("जगह", "Place")}>
          {(f.location || place) && (
            <>
              {f.location}
              {f.location && place && <br />}
              {place}
            </>
          )}
        </Row>
        <Row icon={Phone} label={say("मोबाइल नंबर", "Mobile number")}>
          {f.phone && <span className="tabular-nums">{f.phone.replace(/^(\d{5})(\d{5})$/, "$1 $2")}</span>}
        </Row>
        {department && department.key !== "undecided" && (
          <Row icon={Landmark} label={say("विभाग", "Department")}>
            {say(department.hi, department.en)}
          </Row>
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

function Row({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 border-b border-dashed border-line py-2 last-of-type:border-0">
      <Icon aria-hidden size={20} strokeWidth={1.75} className={`mt-0.5 shrink-0 ${children ? "text-ink" : "text-line"}`} />
      {children ? (
        <p className="min-w-0 animate-written text-base leading-snug break-words">
          <span className="sr-only">{label}: </span>
          {children}
        </p>
      ) : (
        <p className="text-base leading-snug text-muted">{label}</p>
      )}
    </div>
  );
}
