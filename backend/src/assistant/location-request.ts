/**
 * "Use my location" and "open the map" are things only the app can do, so code
 * spots them, not the AI (which can't reach the phone's GPS and, left alone,
 * says it can't). Only asking to *use* a location counts: "my location is near
 * the temple" is the caller describing the place.
 */
export type LocationRequest = 'gps' | 'map';

type Lang = 'hi' | 'en';

const LOCATION = /location|लोकेशन|लोकेशन|coordinates?|कोऑर्डिनेट्स?|कॉर्डिनेट्स?|को-ऑर्डिनेट|\bgps\b|जीपीएस/i;
const USE = /\b(?:use|take|share|get|pick|fetch|detect|grab|send|add)\b|यूज़|यूज|ले लो|ले लीजिए|ले लें|लीजिए|लेलो|लो\b|लें\b|ले\b|उठा|डाल|जोड़|भेज|निकाल|ढूँढ|ढूंढ/i;
const MY_PLACE = /(?:मेरी|मेरा|हमारी)\s+(?:अभी की\s+|मौजूदा\s+)?जगह\s+(?:ले|पता कर|ढूँढ|ढूंढ|जोड़|यूज़|यूज|use|निकाल)|where am i|find me|locate me/i;
const MAP = /\bmaps?\b|मैप|नक्शा|नक्शे|नक़्शा|नक़्शे/i;
const ON_MAP = /\b(?:open|show|pin|pinpoint|drag|mark|choose|pick|point|select|put)\b|खोल|दिखा|पिन|लगा|चुन|मार्क|ड्रैग|खींच|रख/i;

export function locationRequest(text: string): LocationRequest | null {
  if (MAP.test(text) && ON_MAP.test(text)) return 'map';
  if (/\bpin\s*point\b|pinpoint/i.test(text)) return 'map';
  if ((LOCATION.test(text) && USE.test(text)) || MY_PLACE.test(text)) return 'gps';
  return null;
}

const REPLY: Record<LocationRequest, Record<Lang, string>> = {
  gps: { hi: 'ठीक है, फ़ोन से आपकी जगह ले रही हूँ।', en: "Okay, I'm getting your location from the phone." },
  map: { hi: 'ठीक है, नक्शा खोल रही हूँ। पिन को सही जगह पर रखिए।', en: 'Okay, opening the map. Put the pin on the exact spot.' },
};

export const locationReply = (request: LocationRequest, lang: Lang) => REPLY[request][lang];
