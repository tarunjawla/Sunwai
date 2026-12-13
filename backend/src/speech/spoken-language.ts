import { LANGUAGE_CODES, type LanguageCode } from '../assistant/wording/index.js';

/**
 * Which language to listen for.
 *
 * Hindi and English callers are heard as they always were: listening for Hindi
 * in codemix mode, which writes Hindi in Devanagari and English words in Latin
 * letters. Detection alone is worse for them. It hears a Hindi sentence with
 * English words in it as "English" and writes the Hindi in Latin letters, and
 * hears some accented Hindi as Urdu (eval/results/detection.md).
 *
 * But listening for Hindi translates anything else: Kannada comes back as a
 * Hindi sentence. So the other nine languages need detection, and until the
 * conversation has a language the caller is heard both ways (two-listeners.ts).
 */
const KNOWN = new Set<string>(LANGUAGE_CODES);

export const knownLanguage = (asked: string | null | undefined): LanguageCode | null =>
  asked && KNOWN.has(asked) ? (asked as LanguageCode) : null;

/** A language Sunwai speaks that listening for Hindi can't hear: everything but Hindi and English. */
export function otherLanguage(detected: string | null | undefined): LanguageCode | null {
  // Sarvam's live service calls Odia "or-IN".
  const known = knownLanguage(detected === 'or-IN' ? 'od-IN' : detected);
  return known && known !== 'hi-IN' && known !== 'en-IN' ? known : null;
}

/**
 * For Sarvam's live service: the conversation's language (it calls Odia
 * "or-IN"), or "auto" when there is none yet and the caller is heard both ways.
 */
export function liveLanguage(asked: string | null | undefined): string {
  const known = knownLanguage(asked);
  if (!known) return 'auto';
  return known === 'od-IN' ? 'or-IN' : known;
}
