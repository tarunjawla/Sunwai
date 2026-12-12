import { useEffect, useState } from "react";
import { Download, Mail, MessageCircle, Share2 } from "lucide-react";
import type { Answer } from "@/lib/api";
import type { Say } from "@/lib/language";
import { drawReceipt, toBlob, toPdf } from "@/lib/receiptPicture";

const ACTION = "flex min-h-11 items-center gap-2 px-2 font-medium";

/**
 * Phones send the receipt as a picture through their own share menu (WhatsApp, email, Photos).
 * Computers get a PDF to download, and links that open WhatsApp or email with the details as text.
 */
export function ShareReceipt({ answer, say }: { answer: Answer; say: Say }) {
  const reference = answer.ticket!.reference;
  const [picture, setPicture] = useState<File | null>(null);
  const [failed, setFailed] = useState(false);

  // Drawn ahead of the tap: iPhones only open the share menu straight after one.
  useEffect(() => {
    let current = true;
    drawReceipt(answer, say)
      .then((canvas) => toBlob(canvas, "image/png"))
      .then((blob) => current && setPicture(new File([blob], `${reference}.png`, { type: "image/png" })))
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
    // `say` is a new function on every render; the language only changes with the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [answer, reference]);

  const { description, location, city } = answer.fields;
  const text = [
    say(`मेरी शिकायत Sunwai पर दर्ज हो गई है। नंबर: ${reference}`, `My complaint is registered on Sunwai. Number: ${reference}`),
    description,
    [location, city].filter(Boolean).join(", "),
  ]
    .filter(Boolean)
    .join("\n");

  const usesShareMenu = picture !== null && matchMedia("(pointer: coarse)").matches && Boolean(navigator.canShare?.({ files: [picture] }));

  async function share() {
    try {
      await navigator.share({ files: [picture!], text });
    } catch (error) {
      // Closing the menu without choosing anything is not a failure.
      if ((error as Error).name !== "AbortError") download(picture!, picture!.name);
    }
  }

  async function downloadPdf() {
    try {
      download(await toPdf(await drawReceipt(answer, say)), `${reference}.pdf`);
    } catch {
      setFailed(true);
    }
  }

  if (usesShareMenu) {
    return (
      <button onClick={() => void share()} className={`${ACTION} mt-2 px-4`}>
        <Share2 aria-hidden size={18} strokeWidth={1.75} />
        {say("रसीद भेजें या संभालें", "Share or save the receipt")}
      </button>
    );
  }
  return (
    <div className="mt-2 flex flex-wrap gap-x-3 px-2">
      <button onClick={() => void downloadPdf()} className={ACTION}>
        <Download aria-hidden size={18} strokeWidth={1.75} />
        {say("डाउनलोड", "Download")}
      </button>
      <a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className={ACTION}>
        <MessageCircle aria-hidden size={18} strokeWidth={1.75} />
        WhatsApp
      </a>
      <a href={`mailto:?subject=${encodeURIComponent(`Sunwai ${reference}`)}&body=${encodeURIComponent(text)}`} className={ACTION}>
        <Mail aria-hidden size={18} strokeWidth={1.75} />
        {say("ईमेल", "Email")}
      </a>
      {failed && (
        <p role="alert" className="w-full px-2 text-sm">
          {say("रसीद नहीं बन पाई। अपना नंबर लिख लें:", "The receipt could not be made. Please note your number:")} {reference}
        </p>
      )}
    </div>
  );
}

function download(file: Blob, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
