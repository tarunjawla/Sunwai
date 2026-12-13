/**
 * "हाँ, सही है" after the read-back needs no AI: everything was already read back
 * and checked, so code files it at once (about 2 s faster on the turn that matters
 * most). Anything more than a plain yes, such as "हाँ, पर नंबर बदलना है", still
 * goes to the AI.
 */
const YES = new Set([
  'हाँ', 'हां', 'हा', 'जी', 'जी हाँ', 'जी हां', 'हाँ जी', 'हां जी', 'सही', 'सही है', 'हाँ सही है', 'हां सही है', 'जी सही है',
  'हाँ बिल्कुल', 'बिल्कुल', 'बिल्कुल सही', 'बिल्कुल सही है', 'ठीक है', 'हाँ ठीक है', 'हाँ सब सही है', 'सब सही है', 'हाँ दर्ज कर दो',
  'haan', 'han', 'ha', 'ji', 'ji haan', 'haan ji', 'sahi', 'sahi hai', 'haan sahi hai', 'bilkul', 'theek hai', 'haan theek hai',
  'yes', 'yeah', 'yep', 'yes correct', 'correct', 'yes that is correct', 'that is correct',
  'yes it is correct', 'yes thats correct', 'thats correct', 'thats right', 'yes thats right', 'right', 'yes right', 'ok', 'okay', 'yes please', 'please register', 'yes register it', 'go ahead', 'yes go ahead',
]);

export function isPlainYes(text: string): boolean {
  const said = text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[।.,!?"“”‘]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return YES.has(said);
}

export const FILED: Record<'hi' | 'en', string> = {
  hi: 'धन्यवाद, आपकी शिकायत दर्ज हो गई है।',
  en: 'Thank you, your complaint has been registered.',
};
