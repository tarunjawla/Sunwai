/** The screen's own words (labels, buttons) exist in these two. */
export type Lang = "hi" | "en";

/** Picks the Hindi or English text. The screen follows the language the person speaks. */
export type Say = (hi: string, en: string) => string;

export const sayIn =
  (lang: Lang): Say =>
  (hi, en) =>
    lang === "en" ? en : hi;

/** The languages Sunwai hears and answers in (backend/src/assistant/wording). */
export const SPOKEN = ["hi", "en", "bn", "gu", "kn", "ml", "mr", "od", "pa", "ta", "te"] as const;
export type Spoken = (typeof SPOKEN)[number];

/** "kn-IN" -> "kn". Before anything is known it is Hindi. */
export function spokenOf(code: string | null | undefined): Spoken {
  const short = code?.slice(0, 2).toLowerCase() as Spoken;
  return SPOKEN.includes(short) ? short : "hi";
}

const NAMES: Record<Spoken, string> = {
  hi: "Hindi", en: "English", bn: "Bengali", gu: "Gujarati", kn: "Kannada", ml: "Malayalam",
  mr: "Marathi", od: "Odia", pa: "Punjabi", ta: "Tamil", te: "Telugu",
};

/** The language's English name, for officials. Null for Hindi and English, which the dashboard doesn't point out. */
export function spokenName(code: string | null | undefined): string | null {
  const lang = spokenOf(code);
  return lang === "hi" || lang === "en" ? null : NAMES[lang];
}

/**
 * Labels and buttons: Hindi for a Hindi speaker, English for everyone else.
 * What Sunwai asks and reads back is in the caller's own language either way.
 */
export const screenLang = (code: string | null | undefined): Lang => (spokenOf(code) === "hi" ? "hi" : "en");

/** For the page's lang attribute, so the browser picks the right letters. Odia is "or" there. */
export const htmlLang = (code: string | null | undefined) => (spokenOf(code) === "od" ? "or" : spokenOf(code));

// Each language's letters. Devanagari is read as Hindi: Marathi can't be told apart by letters alone.
// Named scripts leave out the danda (।), the full stop that Bengali, Odia and Punjabi share with Hindi.
const SCRIPTS: [RegExp, Spoken][] = [
  [/\p{Script=Devanagari}/u, "hi"],
  [/\p{Script=Bengali}/u, "bn"],
  [/\p{Script=Gurmukhi}/u, "pa"],
  [/\p{Script=Gujarati}/u, "gu"],
  [/\p{Script=Oriya}/u, "od"],
  [/\p{Script=Tamil}/u, "ta"],
  [/\p{Script=Telugu}/u, "te"],
  [/\p{Script=Kannada}/u, "kn"],
  [/\p{Script=Malayalam}/u, "ml"],
];

/** The language a text is written in, going by its letters. Null if they are all Latin. */
export const scriptOf = (text: string): Spoken | null => SCRIPTS.find(([letters]) => letters.test(text))?.[1] ?? null;

// Common Hindi words as people type them in Latin letters.
const ROMAN_HINDI = /\b(?:hai|hain|ka|ki|ke|ko|mein|me|nahi|nahin|paas|wali|wala|raha|rahi|gaya|gayi|bahut|pe|par|aur)\b/i;

/** Before the first reply there is no language to follow, so it is read from the words. */
export const languageOf = (said: string): Spoken => scriptOf(said) ?? (ROMAN_HINDI.test(said) ? "hi" : "en");

/**
 * Which language the mic should listen for. "auto" lets the speech service work
 * it out, which is right for a first sentence but less sure on a short answer
 * like a city name, so once a complaint is under way its language is kept.
 */
export function listenFor(talk: { stage: string; replyLanguage: string } | null): string {
  // A new complaint can come from anyone, in any language.
  if (!talk || talk.stage === "confirmed" || talk.stage === "cancelled") return "auto";
  // People who begin in English often carry on in their own language.
  return spokenOf(talk.replyLanguage) === "en" ? "auto" : `${spokenOf(talk.replyLanguage)}-IN`;
}
