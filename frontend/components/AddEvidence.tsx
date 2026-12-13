import { useEffect, useRef, useState, type ChangeEvent } from "react";
import dynamic from "next/dynamic";
import { Camera, Check, LocateFixed, Map as MapIcon } from "lucide-react";
import { api, type Geo, type PhotoCheck, type PlaceAddress } from "@/lib/api";
import type { Say } from "@/lib/language";
import { shrinkPhoto } from "@/lib/shrinkPhoto";
import type { Point } from "./MapPicker";

const MapPicker = dynamic(() => import("./MapPicker").then((m) => m.MapPicker), { ssr: false });

const ACTION = "flex min-h-11 items-center gap-2 px-2 font-medium disabled:opacity-60";

export interface Located {
  address: PlaceAddress | null;
  source: "gps" | "map";
}

interface Props {
  conversationId: string;
  say: Say;
  /** Places the caller said, most exact first, to open the map there if GPS can't help. */
  spokenPlaces: string[];
  onPhoto: (url: string, check: PhotoCheck | null) => void;
  onLocated: (located: Located) => void;
  photoAdded: boolean;
  located: boolean;
  /** The caller asked by voice: take the GPS, or open the map. Each new id acts once. */
  request?: { kind: "gps" | "map"; id: number } | null;
  /** A voice request ended: located (true), or the caller closed the map (false). */
  onVoiceDone?: (located: boolean) => void;
}

/** Ask the phone where it is: precise first, then a rough fix, which works indoors. */
function whereAmI(): Promise<GeolocationPosition> {
  const ask = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
  return ask({ enableHighAccuracy: true, timeout: 8_000, maximumAge: 60_000 }).catch((err: GeolocationPositionError) =>
    err.code === err.PERMISSION_DENIED ? Promise.reject(err) : ask({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 10 * 60_000 }),
  );
}

/**
 * Optional extras: a photo, and where the problem is. Location comes from GPS,
 * or from a pin the caller places on a map when GPS can't find them. Nothing is
 * required, so a refusal just leaves the complaint as it is.
 */
export function AddEvidence({ conversationId, say, spokenPlaces, onPhoto, onLocated, photoAdded, located, request, onVoiceDone }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<"photo" | "place" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [map, setMap] = useState<{ center: Point | null } | null>(null);
  // Set while a request made by voice is being handled, so the conversation can carry on after it.
  const byVoice = useRef(false);
  const handled = useRef<number | null>(null);
  useEffect(() => {
    if (!request || handled.current === request.id) return;
    handled.current = request.id;
    byVoice.current = true;
    if (request.kind === "gps") void addPlace();
    else void openMap(null);
    // The functions read the latest props; only a new request should act.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  async function addPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy("photo");
    setProblem(null);
    try {
      const photo = await shrinkPhoto(file);
      const { check } = await api.addPhoto(conversationId, photo);
      onPhoto(URL.createObjectURL(photo), check);
    } catch {
      setProblem(say("फ़ोटो नहीं भेज पाए। फिर कोशिश करें।", "The photo couldn't be sent. Try again."));
    } finally {
      setBusy(null);
    }
  }

  async function send(geo: Geo) {
    setBusy("place");
    try {
      const { address } = await api.addLocation(conversationId, geo);
      onLocated({ address, source: geo.source ?? "gps" });
      setProblem(null);
      if (byVoice.current) {
        byVoice.current = false;
        onVoiceDone?.(true);
      }
    } catch {
      setProblem(say("जगह नहीं भेज पाए। फिर कोशिश करें।", "The location couldn't be sent. Try again."));
    } finally {
      setBusy(null);
    }
  }

  /** Opens at the phone's location if known, otherwise at the place the caller said. */
  async function openMap(near: Point | null, why?: string) {
    setProblem(why ?? null);
    let center = near;
    // A spoken landmark often isn't on the map; the area, then the city, usually is.
    for (const place of spokenPlaces) {
      if (center) break;
      center = (await api.findPlace(place).catch(() => null))?.place ?? null;
    }
    setMap({ center });
  }

  async function addPlace() {
    setBusy("place");
    setProblem(null);
    if (!navigator.geolocation) {
      setBusy(null);
      return openMap(null, say("इस फ़ोन से जगह अपने-आप नहीं मिलती। नक्शे पर पिन लगाइए।", "This phone can't share its location. Place the pin on the map."));
    }
    try {
      const { coords } = await whereAmI();
      await send({ lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy), source: "gps" });
    } catch (err) {
      setBusy(null);
      const denied = (err as GeolocationPositionError).code === 1;
      await openMap(
        null,
        denied
          ? say(
              "जगह की अनुमति नहीं मिली। अनुमति देने के लिए पता-बार में बाईं ओर के निशान पर टैप करें, या अभी नक्शे पर पिन लगा दीजिए।",
              "No permission for the location. To allow it, tap the icon at the left of the address bar, or place the pin on the map now.",
            )
          : say("जगह अपने-आप नहीं मिली। नक्शे पर पिन लगा दीजिए।", "Couldn't find your location. Place the pin on the map instead."),
      );
    }
  }

  return (
    <div className="mt-2 flex flex-wrap gap-x-3 px-2">
      <input ref={input} type="file" accept="image/*" capture="environment" onChange={(e) => void addPhoto(e)} className="hidden" />
      <button type="button" onClick={() => input.current?.click()} disabled={busy !== null} className={ACTION}>
        {photoAdded ? <Check aria-hidden size={18} strokeWidth={2} /> : <Camera aria-hidden size={18} strokeWidth={1.75} />}
        {busy === "photo" ? say("फ़ोटो जाँच रहे हैं…", "Checking the photo…") : photoAdded ? say("दूसरी फ़ोटो", "Change photo") : say("फ़ोटो जोड़ें", "Add a photo")}
      </button>
      {!located && (
        <button type="button" onClick={() => void addPlace()} disabled={busy !== null} className={ACTION}>
          <LocateFixed aria-hidden size={18} strokeWidth={1.75} />
          {busy === "place" ? say("जगह ढूँढ रहे हैं…", "Finding you…") : say("मेरी जगह जोड़ें", "Add my location")}
        </button>
      )}
      <button type="button" onClick={() => void openMap(null)} disabled={busy !== null} className={ACTION}>
        <MapIcon aria-hidden size={18} strokeWidth={1.75} />
        {located ? say("पिन बदलें", "Move the pin") : say("नक्शे पर चुनें", "Pick on map")}
      </button>
      {problem && (
        <p role="alert" className="w-full px-2 text-sm">
          {problem}
        </p>
      )}
      {map && (
        <MapPicker
          center={map.center}
          say={say}
          onClose={() => {
            setMap(null);
            if (byVoice.current) {
              byVoice.current = false;
              onVoiceDone?.(false);
            }
          }}
          onPick={(point) => {
            setMap(null);
            void send({ ...point, accuracy: null, source: "map" });
          }}
        />
      )}
    </div>
  );
}
