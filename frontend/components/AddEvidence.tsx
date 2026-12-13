import { useRef, useState, type ChangeEvent } from "react";
import { Camera, Check, LocateFixed } from "lucide-react";
import { api, type Geo } from "@/lib/api";
import type { Say } from "@/lib/language";

const ACTION = "flex min-h-11 items-center gap-2 px-2 font-medium disabled:opacity-60";
// Big enough to see a pothole, small enough for a weak connection.
const LONGEST_SIDE = 1280;

interface Props {
  conversationId: string;
  say: Say;
  onPhoto: (url: string) => void;
  onLocated: () => void;
  photoAdded: boolean;
  located: boolean;
}

/**
 * Optional extras: a photo, and the phone's location. Both are one tap and
 * neither is required, so a refused permission just leaves the complaint as it is.
 */
export function AddEvidence({ conversationId, say, onPhoto, onLocated, photoAdded, located }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"photo" | "place" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function addPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("photo");
    setProblem(null);
    try {
      const photo = await shrink(file);
      await api.addPhoto(conversationId, photo);
      onPhoto(URL.createObjectURL(photo));
    } catch {
      setProblem(say("फ़ोटो नहीं भेज पाए। फिर कोशिश करें।", "The photo couldn't be sent. Try again."));
    } finally {
      setBusy(null);
    }
  }

  function addPlace() {
    if (!navigator.geolocation) {
      setProblem(say("इस फ़ोन से जगह नहीं मिल सकती।", "This phone can't share its location."));
      return;
    }
    setBusy("place");
    setProblem(null);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const geo: Geo = { lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy) };
        try {
          await api.addLocation(conversationId, geo);
          onLocated();
        } catch {
          setProblem(say("जगह नहीं भेज पाए। फिर कोशिश करें।", "The location couldn't be sent. Try again."));
        } finally {
          setBusy(null);
        }
      },
      (err) => {
        setBusy(null);
        setProblem(
          err.code === err.PERMISSION_DENIED
            ? say("जगह की अनुमति नहीं मिली। कोई बात नहीं, बोलकर बताई जगह काफ़ी है।", "No permission for the location. That's fine: the place you said is enough.")
            : say("जगह नहीं मिल पाई। कोई बात नहीं, बोलकर बताई जगह काफ़ी है।", "Couldn't find the location. That's fine: the place you said is enough."),
        );
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    );
  }

  return (
    <div className="mt-2 flex flex-wrap gap-x-3 px-2">
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={(e) => void addPhoto(e)} className="hidden" />
      <button type="button" onClick={() => input.current?.click()} disabled={busy !== null} className={ACTION}>
        {photoAdded ? <Check aria-hidden size={18} strokeWidth={2} /> : <Camera aria-hidden size={18} strokeWidth={1.75} />}
        {busy === "photo" ? say("भेज रहे हैं…", "Sending…") : photoAdded ? say("दूसरी फ़ोटो", "Change photo") : say("फ़ोटो जोड़ें", "Add a photo")}
      </button>
      {!located && (
        <button type="button" onClick={addPlace} disabled={busy !== null} className={ACTION}>
          <LocateFixed aria-hidden size={18} strokeWidth={1.75} />
          {busy === "place" ? say("जगह ढूँढ रहे हैं…", "Finding you…") : say("मेरी जगह जोड़ें", "Add my location")}
        </button>
      )}
      {problem && (
        <p role="alert" className="w-full px-2 text-sm">
          {problem}
        </p>
      )}
    </div>
  );
}

/** Phones take photos of several MB; this sends a JPEG of a few hundred KB. */
async function shrink(file: File): Promise<Blob> {
  try {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("no blob"))), "image/jpeg", 0.75));
  } catch {
    // Some formats (like HEIC on older browsers) can't be drawn: send it as it is.
    return file;
  }
}
