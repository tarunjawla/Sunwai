/**
 * Saaras v4 sometimes writes its list of hint words ("keyterms") in place of what
 * was said: on a clip saying "PIN code" it returned
 * "streetlight,pothole,drainage,garbage,complaint", 3 times out of 3. Nobody says
 * three hint words in a row, so a transcript that does is treated as unheard.
 */
export function leakedHints(text: string, hints: readonly string[]): boolean {
  if (hints.length < 3) return false;
  const any = hints.map((h) => h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?:\\b(?:${any})\\b[\\s,.;]*){3,}`, 'i').test(text);
}

/** The transcript, or "" if it is only the hint list. */
export const withoutLeak = (text: string, hints: readonly string[]) => (leakedHints(text, hints) ? '' : text);
