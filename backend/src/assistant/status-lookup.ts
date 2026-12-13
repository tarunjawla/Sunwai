import { normalizeIndianMobile } from '../common/phone.js';
import { departmentName, departmentOf, type Department, type FiledFields } from './departments.js';
import type { TicketStatus } from '../tickets/ticket.model.js';
import { LANGS, WORDING, inEvery, saysAny, scriptLang, type Lang } from './wording/index.js';

/**
 * "मेरी शिकायत का क्या हुआ?" answered from saved data, without the AI: the
 * lookup is done and worded by code, so it can't invent a status.
 *
 * Anyone can say any number, so only the status, department and date are
 * spoken: never the place, the problem or the phone number.
 */

const ASKING = /क्या हुआ|क्या हाल|स्थिति|स्टेटस|status|kya hua|kya hal|update|अपडेट|कहाँ तक|track|ट्रैक|पता कर|what happened|what's happening|happened to/i;
const COMPLAINT = /शिकायत|कंप्लेंट|complaint|shikayat|shikayat|reference|रेफ़रेंस|रेफरेंस/i;

export const STATUS_ASK = inEvery((wording) => wording.statusAsk);
const NOT_FOUND = inEvery((wording) => wording.notFound);
const GIVE_UP = inEvery((wording) => wording.giveUp);

export type StatusQuery = { reference: string } | { phone: string } | { nothing: true };

/** Finds "SUN 817770", "S.U.N. 817770" or "एस यू एन 817770" in what was said. */
export function referenceIn(text: string): string | null {
  const latin = text.replace(/एस/g, 'S').replace(/यू/g, 'U').replace(/एन/g, 'N');
  const match = latin.match(/S[\s.-]*U[\s.-]*N[\s.-]*((?:\d[\s.,-]*){6})/i);
  return match ? `SUN-${match[1].replace(/\D/g, '')}` : null;
}

/**
 * What to look up, 'ask' to ask for a number, or null if this isn't about a status.
 * `awaiting`: Sunwai has just asked for a complaint number.
 * `free`: no complaint is being filed right now, so a question can't be mistaken for one.
 */
export function statusQuery(text: string, at: { awaiting: boolean; free: boolean }): StatusQuery | 'ask' | null {
  const reference = referenceIn(text);
  if (reference && (at.free || at.awaiting)) return { reference };
  const phone = normalizeIndianMobile(text.replace(/\D/g, ''));
  if (at.awaiting) return phone ? { phone } : { nothing: true };
  if (at.free && ASKING.test(text) && COMPLAINT.test(text)) return phone ? { phone } : 'ask';
  return null;
}

/** Sunwai's last line asked for a number, and how many times in a row it found nothing. */
export function waitingForNumber(lastReply: string | undefined): { awaiting: boolean; misses: number } {
  if (!lastReply) return { awaiting: false, misses: 0 };
  const asked = Object.values(STATUS_ASK).includes(lastReply);
  const missed = Object.values(NOT_FOUND).includes(lastReply);
  return { awaiting: asked || missed, misses: missed ? 1 : 0 };
}

export interface FoundTicket {
  reference: string;
  status: TicketStatus;
  fields: FiledFields;
  createdAt: Date;
}

/** Asked after "fixed", so the citizen, not only the office, decides whether it is. */
const VERIFY = inEvery((wording) => wording.verify);
export const REOPENED = inEvery((wording) => wording.reopened);
export const CONFIRMED = inEvery((wording) => wording.confirmed);
const NOT_FIXED = /नहीं|नही|ना\b|not|no\b|अभी भी|still|वैसा ही|वैसे ही|खराब|ख़राब/i;
const FIXED = /हाँ|हां|हा\b|yes|ठीक हो|हो गया|fixed|done/i;
// The other languages' words for no and yes, matched as whole words.
const OTHERS = LANGS.filter((lang) => lang !== 'hi' && lang !== 'en');
const NO_WORDS = OTHERS.flatMap((lang) => WORDING[lang].no);
const YES_WORDS = OTHERS.flatMap((lang) => WORDING[lang].yes);

/** After "is it really fixed?": which complaint, and what the citizen said. Null if they said something else. */
export function verdictOn(lastReply: string | undefined, text: string): { reference: string; fixed: boolean } | null {
  if (!lastReply || !Object.values(VERIFY).some((q) => lastReply.endsWith(q))) return null;
  const reference = referenceIn(lastReply);
  if (!reference) return null;
  if (NOT_FIXED.test(text) || saysAny(text, NO_WORDS)) return { reference, fixed: false };
  if (FIXED.test(text) || saysAny(text, YES_WORDS)) return { reference, fixed: true };
  return null;
}

export interface StatusAnswer {
  reference: string;
  status: TicketStatus;
  department: Department;
  filedAt: string;
  /** Complaints filed from the same phone number, when looked up by phone. */
  count: number;
  /** An official added a photo of the fix, viewable at /assistant/proof/:reference. */
  proof: boolean;
}

export function statusReply(found: FoundTicket[], byPhone: boolean, lang: Lang): { reply: string; lookup: StatusAnswer } {
  const t = found[0];
  const department = departmentOf(t.fields);
  const wording = WORDING[lang];
  const date = t.createdAt.toLocaleDateString(wording.locale, { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const ref = spokenCode(t.reference);
  const many = byPhone && found.length > 1;
  const resolved = t.status === 'resolved';
  const proof = resolved && Boolean(t.fields.proofAt);
  const after = resolved ? `${proof ? wording.proof : ''} ${wording.verify}` : null;
  const handled = department.key === 'undecided' ? '' : ` ${(wording.handledByInStatus ?? wording.handledBy)(departmentName(department, lang))}`;
  const reply =
    `${many ? wording.manyFromNumber(found.length) : ''}${wording.complaintFiledOn(ref, date)} ` +
    `${wording.now[t.status]}${after ?? `${handled} ${wording.newComplaint}`}`;
  return { reply, lookup: { reference: t.reference, status: t.status, department, filedAt: t.createdAt.toISOString(), count: byPhone ? found.length : 1, proof } };
}

export const notFoundReply = (misses: number, lang: Lang) => (misses >= 1 ? GIVE_UP : NOT_FOUND)[lang];

/** "SUN-482113" -> "S U N 4 8 2 1 1 3", so the voice reads it letter by letter. */
export const spokenReference = (reference: string, lang: Lang): string => WORDING[lang].reference(spokenCode(reference));

// Common Hindi words as people type them in Latin letters.
const ROMAN_HINDI = /\b(?:hai|hain|ka|ki|ke|ko|mein|meri|mera|kya|hua|nahi|paas|se|aur)\b/i;

/** Before the conversation has a language, it is read from the words. */
export const languageOfText = (text: string): Lang => scriptLang(text) ?? (ROMAN_HINDI.test(text) ? 'hi' : 'en');

export const spokenCode = (reference: string) => reference.replace('-', ' ').split('').join(' ').replace(/\s+/g, ' ');
