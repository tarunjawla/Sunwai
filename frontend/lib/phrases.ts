import type { Answer } from "./api";
import type { Lang, Spoken } from "./language";

/**
 * What Sunwai says the moment someone stops talking, while the AI works out a
 * reply. It fits what they were just asked, and never says "understood" or
 * "filed", because at that point neither is true yet.
 *
 * Each phrase is a recording in public/phrases. After changing one, run
 * `node scripts/record-phrases.mjs` with the backend running.
 */
export const PHRASES = {
  problem: {
    hi: ["अच्छा, एक second…", "जी, लिख रही हूँ…", "ठीक है, देखती हूँ…"],
    en: ["Okay, one moment…", "Alright, let me write that down…", "Right, let me see…"],
  },
  place: {
    hi: ["जगह देख रही हूँ…", "जी, जगह लिख रही हूँ…", "ठीक है, जगह देखती हूँ…"],
    en: ["Looking at the place…", "Okay, noting the place…", "Right, let me add the place…"],
  },
  road: {
    hi: ["अच्छा, सड़क के बारे में लिख रही हूँ…", "जी, ये काम की बात है…", "ठीक है, ये भी लिख लेती हूँ…"],
    en: ["Okay, noting the road…", "Right, that's useful…", "Alright, let me add that…"],
  },
  number: {
    hi: ["नंबर देख रही हूँ…", "जी, नंबर लिख रही हूँ…", "अच्छा, नंबर जाँच लेती हूँ…"],
    en: ["Checking the number…", "Okay, noting the number…", "Let me look at that number…"],
  },
  confirm: {
    hi: ["जी, बस एक second…", "अच्छा, अभी देखती हूँ…", "ठीक है, ज़रा रुकिए…"],
    en: ["Alright, one second…", "Okay, just a moment…", "Right, give me a second…"],
  },
  /** Anything else, such as "I don't know". */
  other: {
    hi: ["जी, एक second…", "अच्छा जी, देखती हूँ…", "ठीक है, बस एक पल…"],
    en: ["Okay, one second…", "Alright, let me see…", "Sure, just a moment…"],
  },
} satisfies Record<string, Record<Lang, string[]>>;

export type Moment = keyof typeof PHRASES;

/**
 * The other languages have three phrases each, said at any moment. Translated,
 * and not yet checked by native speakers.
 */
export const WAITING: Record<Exclude<Spoken, Lang>, string[]> = {
  bn: ["আচ্ছা, এক সেকেন্ড…", "ঠিক আছে, লিখে নিচ্ছি…", "একটু অপেক্ষা করুন…"],
  gu: ["સારું, એક સેકન્ડ…", "જી, લખી રહી છું…", "બસ એક ક્ષણ…"],
  kn: ["ಸರಿ, ಒಂದು ಕ್ಷಣ…", "ಸರಿ, ಬರೆದುಕೊಳ್ಳುತ್ತಿದ್ದೇನೆ…", "ಒಂದು ನಿಮಿಷ…"],
  ml: ["ശരി, ഒരു നിമിഷം…", "ശരി, എഴുതുന്നു…", "ഒന്ന് നോക്കട്ടെ…"],
  mr: ["बरं, एक सेकंद…", "हो, लिहून घेते…", "ठीक आहे, एक क्षण…"],
  od: ["ଆଚ୍ଛା, ଏକ ସେକେଣ୍ଡ…", "ଠିକ୍ ଅଛି, ଲେଖୁଛି…", "ଟିକେ ରୁହନ୍ତୁ…"],
  pa: ["ਅੱਛਾ, ਇੱਕ ਸਕਿੰਟ…", "ਜੀ, ਲਿਖ ਰਹੀ ਹਾਂ…", "ਠੀਕ ਹੈ, ਬੱਸ ਇੱਕ ਪਲ…"],
  ta: ["சரி, ஒரு நிமிடம்…", "சரி, எழுதிக்கொள்கிறேன்…", "கொஞ்சம் பொறுங்கள்…"],
  te: ["సరే, ఒక్క క్షణం…", "సరే, రాసుకుంటున్నాను…", "ఒక్క నిమిషం…"],
};

const hasMoments = (lang: Spoken): lang is Lang => lang === "hi" || lang === "en";

/** What can be said in this language at this moment. */
export const phrasesFor = (lang: Spoken, moment: Moment): string[] => (hasMoments(lang) ? PHRASES[moment][lang] : WAITING[lang]);

const UNSURE = /पता नहीं|नहीं पता|मालूम नहीं|नहीं मालूम|याद नहीं|pata nahi|nahi pata|don['’]?t know|not sure|no idea/i;
const DIGIT_WORDS =
  /शून्य|ज़ीरो|जीरो|एक|दो|तीन|चार|पाँच|पांच|छह|छः|सात|आठ|नौ|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|double|triple)\b/gi;

const saysNumber = (text: string) =>
  /\d{5}/.test(text.replace(/[\s,.-]/g, "")) || (text.match(DIGIT_WORDS)?.length ?? 0) >= 5;

/** Which phrases fit: from what is known so far, the question just `asked`, and what the person `said`. */
export function momentOf(last: Pick<Answer, "stage" | "fields"> | null, asked: string, said: string): Moment {
  if (UNSURE.test(said)) return "other";
  if (!last || last.stage === "confirmed" || last.stage === "cancelled" || !last.fields.description) return "problem";
  if (saysNumber(said)) return "number";
  if (last.stage === "confirming") return "confirm";
  if (/हाईवे|highway/i.test(asked)) return "road";
  if (!last.fields.location || !last.fields.city) return "place";
  return "other";
}

/** Any of the choices except the one used last, so nothing is said twice in a row. */
export function pickOther(choices: string[], previous: string | null): string {
  const fresh = choices.filter((choice) => choice !== previous);
  return fresh[Math.floor(Math.random() * fresh.length)];
}

export const recordingOf = (lang: Spoken, moment: Moment, text: string) =>
  hasMoments(lang)
    ? `/phrases/${lang}-${moment}-${PHRASES[moment][lang].indexOf(text) + 1}.mp3`
    : `/phrases/${lang}-wait-${WAITING[lang].indexOf(text) + 1}.mp3`;
