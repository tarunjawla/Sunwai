import { LANGS, WORDING, inEvery, plain } from './wording/index.js';

/**
 * "हाँ, सही है" after the read-back needs no AI: everything was already read back
 * and checked, so code files it at once (about 2 s faster on the turn that matters
 * most). Anything more than a plain yes, such as "हाँ, पर नंबर बदलना है", still
 * goes to the AI. Each language's own words for yes are in wording/.
 */
const YES = new Set(LANGS.flatMap((lang) => WORDING[lang].yes.map(plain)));

export const isPlainYes = (text: string): boolean => YES.has(plain(text));

export const FILED = inEvery((wording) => wording.filed);
