import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Camera, Check, CloudOff, LocateFixed, Phone, Play, Trash2 } from "lucide-react";
import type { Say } from "@/lib/language";
import type { Kept } from "@/lib/offlineQueue";

const ACTION = "flex min-h-11 items-center gap-2 px-2 font-medium disabled:opacity-60";

interface Props {
  item: Kept;
  say: Say;
  /** This one is being sent right now. */
  sending: boolean;
  onPhone: (phone: string) => void;
  /** Resolves false if the photo couldn't be used. */
  onPhoto: (file: File) => Promise<boolean>;
  onLocate: () => void;
  onRemove: () => void;
}

/**
 * A complaint recorded with no connection. Until it is sent it shows a temporary
 * number and lets the caller add a photo, their location and a mobile number.
 * Once the server has filed it, the same card shows the real complaint number.
 */
export function KeptOffline({ item, say, sending, onPhone, onPhoto, onLocate, onRemove }: Props) {
  if (item.filed) return <Filed item={item} say={say} onRemove={onRemove} />;
  if (item.failed) {
    return (
      <section role="alert" className="rounded-lg border-2 border-danger bg-receipt px-4 py-3">
        <p className="text-lg leading-snug font-medium">
          {item.failed === "unheard"
            ? say("रिकॉर्डिंग में कुछ सुनाई नहीं दिया। कृपया फिर से बोलकर बताएँ।", "Nothing could be heard in the recording. Please say it again.")
            : say("ये रिकॉर्डिंग दर्ज नहीं हो पाई। कृपया फिर से बोलकर बताएँ।", "This recording couldn't be filed. Please say it again.")}
        </p>
        <p className="text-sm text-muted tabular-nums">{item.tempId}</p>
        <button type="button" onClick={onRemove} className={`${ACTION} -ml-2`}>
          <Check aria-hidden size={18} strokeWidth={2} />
          {say("ठीक है", "OK")}
        </button>
      </section>
    );
  }
  return <Waiting item={item} say={say} sending={sending} onPhone={onPhone} onPhoto={onPhoto} onLocate={onLocate} onRemove={onRemove} />;
}

function Waiting({ item, say, sending, onPhone, onPhoto, onLocate, onRemove }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const [badPhoto, setBadPhoto] = useState(false);
  const [sure, setSure] = useState(false);

  async function addPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setAdding(true);
    setBadPhoto(false);
    await onPhoto(file)
      .then((added) => setBadPhoto(!added), () => setBadPhoto(true))
      .finally(() => setAdding(false));
  }

  return (
    <section aria-label={say("ऑफ़लाइन सेव की गई शिकायत", "Complaint saved offline")} className="rounded-lg border-2 border-ink bg-receipt px-4 py-3">
      <p className="flex items-center gap-2 text-sm text-muted">
        <CloudOff aria-hidden size={16} strokeWidth={1.75} />
        {item.onlyHere ? say("इस पेज में रखी है · अस्थायी नंबर", "Kept on this page · temporary number") : say("इस फ़ोन में सेव है · अस्थायी नंबर", "Saved on this phone · temporary number")}
      </p>
      <p className="text-3xl leading-tight font-semibold tabular-nums">{item.tempId}</p>
      <p role="status" className="mt-1 text-lg leading-snug font-medium">
        {sending ? say("नेटवर्क आ गया, भेज रहे हैं…", "Signal is back, sending…") : say("नेटवर्क आते ही अपने-आप दर्ज हो जाएगी।", "It will be filed by itself when the signal returns.")}
      </p>
      {item.onlyHere ? (
        // The phone's storage refused it, so closing the page would lose it.
        <p role="alert" className="text-base leading-snug font-medium text-danger">
          {say("ये फ़ोन इसे सेव नहीं कर पाया। नेटवर्क आने तक ये पेज खुला रखें।", "This phone couldn't save it. Keep this page open until the signal returns.")}
        </p>
      ) : (
        <p className="text-base leading-snug text-muted">
          {say("पेज बंद हो जाए तो बाद में Sunwai फिर खोल लें, ये यहीं मिलेगी।", "If this page closes, open Sunwai again later. It will still be here.")}
        </p>
      )}

      <div className="mt-2 border-t border-dashed border-line pt-2">
        <label className="flex items-center gap-3 py-1">
          <Phone aria-hidden size={20} strokeWidth={1.75} className="shrink-0" />
          <span className="sr-only">{say("मोबाइल नंबर", "Mobile number")}</span>
          <input
            type="tel"
            inputMode="numeric"
            autoComplete="off"
            maxLength={11}
            defaultValue={item.phone?.replace(/^(\d{5})(\d{5})$/, "$1 $2") ?? ""}
            onChange={(e) => onPhone(e.target.value)}
            // What is being sent is already on its way: a change now would stay on the phone.
            disabled={sending}
            placeholder={say("मोबाइल नंबर (चाहें तो)", "Mobile number (optional)")}
            className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-receipt px-3 text-lg tabular-nums placeholder:text-base placeholder:text-muted"
          />
        </label>
        <p className="pl-8 text-sm text-muted">{say("स्थिति बदलने पर SMS के लिए। सिर्फ़ अधिकारियों को दिखेगा।", "For an SMS when the status changes. Only officials will see it.")}</p>
      </div>

      <div className="mt-1 flex flex-wrap gap-x-3">
        <Listen item={item} say={say} />
        <input ref={input} type="file" accept="image/*" capture="environment" onChange={(e) => void addPhoto(e)} className="hidden" />
        <button type="button" onClick={() => input.current?.click()} disabled={adding || sending} className={ACTION}>
          {item.photo ? <Check aria-hidden size={18} strokeWidth={2} /> : <Camera aria-hidden size={18} strokeWidth={1.75} />}
          {item.photo ? say("फ़ोटो जुड़ गई", "Photo added") : say("फ़ोटो जोड़ें", "Add a photo")}
        </button>
        {item.place === "found" ? (
          <p className={ACTION}>
            <Check aria-hidden size={18} strokeWidth={2} />
            {say("फ़ोन की जगह जुड़ गई", "Phone's location added")}
          </p>
        ) : (
          <button type="button" onClick={onLocate} disabled={item.place === "finding" || sending} className={ACTION}>
            <LocateFixed aria-hidden size={18} strokeWidth={1.75} />
            {item.place === "finding" ? say("जगह ढूँढ रहे हैं…", "Finding you…") : say("मेरी जगह जोड़ें", "Add my location")}
          </button>
        )}
        <button type="button" onClick={() => (sure ? onRemove() : setSure(true))} onBlur={() => setSure(false)} disabled={sending} className={`${ACTION} ${sure ? "text-danger" : "text-muted"}`}>
          <Trash2 aria-hidden size={18} strokeWidth={1.75} />
          {sure ? say("पक्का हटाएँ? फिर दबाएँ", "Really delete? Tap again") : say("हटाएँ", "Delete")}
        </button>
      </div>
      {badPhoto && (
        <p role="alert" className="text-base leading-snug font-medium text-danger">
          {say("ये फ़ोटो नहीं जुड़ सकी। कैमरे से नई फ़ोटो लें।", "That photo couldn't be added. Take a new one with the camera.")}
        </p>
      )}
    </section>
  );
}

/** Plays the recording back, so the caller can check what was kept. */
function Listen({ item, say }: { item: Kept; say: Say }) {
  const player = useRef<HTMLAudioElement | null>(null);
  useEffect(
    () => () => {
      player.current?.pause();
      if (player.current) URL.revokeObjectURL(player.current.src);
    },
    [],
  );
  function play() {
    player.current ??= new Audio(URL.createObjectURL(new Blob([item.audio], { type: "audio/wav" })));
    player.current.currentTime = 0;
    void player.current.play().catch(() => undefined);
  }
  return (
    <button type="button" onClick={play} className={ACTION}>
      <Play aria-hidden size={18} strokeWidth={1.75} />
      {say(`${item.seconds} सेकंड की रिकॉर्डिंग सुनें`, `Hear the ${item.seconds} second recording`)}
    </button>
  );
}

function Filed({ item, say, onRemove }: { item: Kept; say: Say; onRemove: () => void }) {
  const filed = item.filed!;
  const department = filed.department && filed.department.key !== "undecided" ? say(filed.department.hi, filed.department.en) : null;
  return (
    <section aria-label={say("दर्ज हुई शिकायत", "Filed complaint")} className="relative rounded-lg border-2 border-ink bg-receipt px-4 py-3">
      <p className="text-sm text-muted">{say("शिकायत नंबर", "Complaint number")}</p>
      <p className="text-3xl leading-tight font-semibold tabular-nums">{filed.reference}</p>
      <p role="status" className="mt-1 text-lg leading-snug font-medium text-done">
        {say("नेटवर्क आते ही दर्ज हो गई।", "Filed as soon as the signal returned.")}
      </p>
      <p className="text-sm text-muted">
        {say("पहले इसका अस्थायी नंबर था", "Its temporary number was")} <span className="tabular-nums">{item.tempId}</span>
      </p>
      <dl className="mt-2 border-t border-dashed border-line pt-2 text-base leading-snug">
        {(
          [
            [say("समस्या", "Problem"), filed.description],
            [say("जगह", "Place"), filed.place],
            [say("आमतौर पर ज़िम्मेदार विभाग", "Usually handled by"), department],
          ] as const
        ).map(
          ([label, text]) =>
            text && (
              <div key={label} className="py-0.5">
                <dt className="text-sm text-muted">{label}</dt>
                <dd>{text}</dd>
              </div>
            ),
        )}
      </dl>
      {!filed.place && <p className="mt-1 text-base leading-snug font-medium">{say("जगह समझ नहीं आई। नई शिकायत में जगह बोलकर बताएँ।", "The place wasn't clear. Please file again and say where it is.")}</p>}
      {filed.others > 0 && (
        <p className="mt-1 text-base leading-snug font-medium">
          {say(`इसी जगह की ${filed.others + 1} शिकायतें एक साथ जोड़ी गईं।`, `${filed.others + 1} reports of this spot are now grouped together.`)}
        </p>
      )}
      <p className="mt-1 text-sm leading-snug text-muted">
        {say("ये बिना दोहराए दर्ज हुई है। कुछ ग़लत लगे तो बोलकर नई शिकायत दर्ज करें।", "It was filed without being read back to you. If anything looks wrong, file it again by voice.")}
      </p>
      <button type="button" onClick={onRemove} className={`${ACTION} -ml-2`}>
        <Check aria-hidden size={18} strokeWidth={2} />
        {say("ठीक है", "OK")}
      </button>
    </section>
  );
}
