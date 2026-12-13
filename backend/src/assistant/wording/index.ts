import type { TicketStatus } from '../../tickets/ticket.model.js';
import { bn } from './bn.js';
import { en } from './en.js';
import { gu } from './gu.js';
import { hi } from './hi.js';
import { kn } from './kn.js';
import { ml } from './ml.js';
import { mr } from './mr.js';
import { od } from './od.js';
import { pa } from './pa.js';
import { ta } from './ta.js';
import { te } from './te.js';

/**
 * The languages Sunwai hears and answers in: the ones Sarvam's voice can speak.
 *
 * Everything Sunwai says that must be exactly right (the read-back, the digits of
 * a phone number, a complaint's status) is worded by code, not by the AI. Each
 * language has one file here with those sentences, so someone who speaks it can
 * check and correct it in one place. Hindi and English are the originals; the
 * others were translated from them.
 */
export const LANGS = ['hi', 'en', 'bn', 'gu', 'kn', 'ml', 'mr', 'od', 'pa', 'ta', 'te'] as const;
export type Lang = (typeof LANGS)[number];

/** As Sarvam and the AI name them. */
export const LANGUAGE_CODES = ['hi-IN', 'en-IN', 'bn-IN', 'gu-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'od-IN', 'pa-IN', 'ta-IN', 'te-IN'] as const;
export type LanguageCode = (typeof LANGUAGE_CODES)[number];

export const LANGUAGE_NAMES: Record<Lang, string> = {
  hi: 'Hindi',
  en: 'English',
  bn: 'Bengali',
  gu: 'Gujarati',
  kn: 'Kannada',
  ml: 'Malayalam',
  mr: 'Marathi',
  od: 'Odia',
  pa: 'Punjabi',
  ta: 'Tamil',
  te: 'Telugu',
};

export interface Wording {
  /** For dates. Latin digits, so the voice reads them the same way in every language. */
  locale: string;
  /** Zero to nine, to read a phone number out digit by digit. */
  digits: [string, string, string, string, string, string, string, string, string, string];
  /** A plain "yes" and nothing more, as speech recognition writes it. */
  yes: string[];
  /** A plain "no" or "not fixed", in answer to "is it really fixed?". */
  no: string[];
  ask: { category: string; description: string; location: string; city: string; phone: string };
  badPhone: string;
  askRoad: string;
  heardTwoWays: string;
  sayAgain: string;
  /** {phone} is replaced by the saved number, spoken digit by digit. */
  readBack: (problem: string, place: string) => string;
  filed: string;
  gettingLocation: string;
  openingMap: string;
  statusAsk: string;
  notFound: string;
  giveUp: string;
  now: Record<TicketStatus, string>;
  verify: string;
  /** Starts with a space: it follows another sentence. */
  proof: string;
  reopened: string;
  confirmed: string;
  /** Ends with a space: another sentence follows. */
  manyFromNumber: (count: number) => string;
  complaintFiledOn: (reference: string, date: string) => string;
  /** "Usually": who owns a road can differ, and nothing has been sent to them. */
  handledBy: (department: string) => string;
  /** The same, as worded in a status answer, where it differs. */
  handledByInStatus?: (department: string) => string;
  newComplaint: string;
  reference: (spaced: string) => string;
  others: (count: number) => string;
  departments: { water: string; electricity: string; municipal: string; undecided: string };
  /** The text message sent when an official changes the status. */
  sms: Record<TicketStatus, (reference: string) => string>;
}

export const WORDING: Record<Lang, Wording> = { hi, en, bn, gu, kn, ml, mr, od, pa, ta, te };

/** "kn-IN" -> "kn". Anything unknown is Hindi, the most widely understood. */
export function langOf(language: string | null | undefined): Lang {
  const short = language?.slice(0, 2).toLowerCase();
  if (short === 'or') return 'od'; // Odia's other code
  return (LANGS as readonly string[]).includes(short ?? '') ? (short as Lang) : 'hi';
}

export const codeOf = (lang: Lang): LanguageCode => `${lang}-IN`;

/** One sentence in every language, keyed by language. */
export function inEvery<T>(pick: (wording: Wording) => T): Record<Lang, T> {
  return Object.fromEntries(LANGS.map((lang) => [lang, pick(WORDING[lang])])) as Record<Lang, T>;
}

// Each language's letters. Devanagari is read as Hindi: Marathi can't be told apart by letters alone.
// Named scripts leave out the danda (।), the full stop that Bengali, Odia and Punjabi share with Hindi.
const SCRIPTS: [RegExp, Lang][] = [
  [/\p{Script=Devanagari}/u, 'hi'],
  [/\p{Script=Bengali}/u, 'bn'],
  [/\p{Script=Gurmukhi}/u, 'pa'],
  [/\p{Script=Gujarati}/u, 'gu'],
  [/\p{Script=Oriya}/u, 'od'],
  [/\p{Script=Tamil}/u, 'ta'],
  [/\p{Script=Telugu}/u, 'te'],
  [/\p{Script=Kannada}/u, 'kn'],
  [/\p{Script=Malayalam}/u, 'ml'],
];

/** The language a text is written in, going by its letters. Null if they are all Latin. */
export const scriptLang = (text: string): Lang | null => SCRIPTS.find(([letters]) => letters.test(text))?.[1] ?? null;

/** Lower case, with punctuation removed, so "ಹೌದು." and "ಹೌದು" compare equal. */
export const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[।.,!?"“”‘]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** True if what was said contains any of the words or phrases, as whole words. */
export function saysAny(text: string, phrases: string[]): boolean {
  const said = ` ${plain(text)} `;
  return phrases.some((phrase) => said.includes(` ${plain(phrase)} `));
}
