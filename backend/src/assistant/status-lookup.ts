import { normalizeIndianMobile } from '../common/phone.js';
import { departmentOf, type Department, type FiledFields } from './departments.js';
import type { TicketStatus } from '../tickets/ticket.model.js';

/**
 * "मेरी शिकायत का क्या हुआ?" answered from saved data, without the AI: the
 * lookup is done and worded by code, so it can't invent a status.
 *
 * Anyone can say any number, so only the status, department and date are
 * spoken: never the place, the problem or the phone number.
 */

type Lang = 'hi' | 'en';

const ASKING = /क्या हुआ|क्या हाल|स्थिति|स्टेटस|status|kya hua|kya hal|update|अपडेट|कहाँ तक|track|ट्रैक|पता कर|what happened|what's happening|happened to/i;
const COMPLAINT = /शिकायत|कंप्लेंट|complaint|shikayat|shikayat|reference|रेफ़रेंस|रेफरेंस/i;

export const STATUS_ASK: Record<Lang, string> = {
  hi: 'अपना शिकायत नंबर बताइए, जैसे S U N और छह अंक। या वो मोबाइल नंबर, जिससे शिकायत की थी।',
  en: 'Please tell me your complaint number, like S U N and six digits, or the mobile number you filed it with.',
};
const NOT_FOUND: Record<Lang, string> = {
  hi: 'उस नंबर से कोई शिकायत नहीं मिली। एक बार फिर बताइए?',
  en: "I couldn't find a complaint with that number. Could you say it again?",
};
const GIVE_UP: Record<Lang, string> = {
  hi: 'माफ़ कीजिए, वो शिकायत नहीं मिली। क्या कोई नई शिकायत दर्ज करनी है?',
  en: "Sorry, I couldn't find it. Would you like to file a new complaint?",
};
const NOW: Record<TicketStatus, Record<Lang, string>> = {
  open: { hi: 'अभी इस पर काम शुरू नहीं हुआ है।', en: "It hasn't been picked up yet." },
  in_progress: { hi: 'अभी इस पर काम चल रहा है।', en: 'It is being worked on.' },
  resolved: { hi: 'ये ठीक कर दी गई है।', en: 'It has been marked fixed.' },
  rejected: { hi: 'ये बंद कर दी गई है।', en: 'It has been closed.' },
};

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
const VERIFY: Record<Lang, string> = {
  hi: 'क्या ये सच में ठीक हो गया? अगर नहीं, तो कहिए "नहीं हुआ", मैं इसे फिर से खोल दूँगी।',
  en: 'Is it really fixed? If not, say "not fixed" and I will reopen it.',
};
const PROOF: Record<Lang, string> = { hi: ' अधिकारियों ने ठीक होने की फ़ोटो भी लगाई है।', en: ' The officials added a photo of the fix.' };
export const REOPENED: Record<Lang, string> = {
  hi: 'माफ़ कीजिए। मैंने ये शिकायत फिर से खोल दी है, और अधिकारियों को दिखेगा कि आपने बताया ये ठीक नहीं हुआ।',
  en: "Sorry about that. I've reopened the complaint, and officials will see that you said it isn't fixed.",
};
export const CONFIRMED: Record<Lang, string> = {
  hi: 'बताने के लिए धन्यवाद। मैंने अधिकारियों के लिए दर्ज कर दिया है कि ये ठीक हो गया।',
  en: "Thank you for confirming. I've noted for the officials that it's fixed.",
};
const NOT_FIXED = /नहीं|नही|ना\b|not|no\b|अभी भी|still|वैसा ही|वैसे ही|खराब|ख़राब/i;
const FIXED = /हाँ|हां|हा\b|yes|ठीक हो|हो गया|fixed|done/i;

/** After "is it really fixed?": which complaint, and what the citizen said. Null if they said something else. */
export function verdictOn(lastReply: string | undefined, text: string): { reference: string; fixed: boolean } | null {
  if (!lastReply || !Object.values(VERIFY).some((q) => lastReply.endsWith(q))) return null;
  const reference = referenceIn(lastReply);
  if (!reference) return null;
  if (NOT_FIXED.test(text)) return { reference, fixed: false };
  if (FIXED.test(text)) return { reference, fixed: true };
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
  const date = t.createdAt.toLocaleDateString(lang === 'en' ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  const ref = spokenCode(t.reference);
  const many = byPhone && found.length > 1;
  const resolved = t.status === 'resolved';
  const proof = resolved && Boolean(t.fields.proofAt);
  const after = resolved ? `${proof ? PROOF[lang] : ''} ${VERIFY[lang]}` : null;
  const handled = department.key === 'undecided' ? '' : lang === 'en' ? ` This is usually handled by ${department.en.replace(/ \(.*\)/, '')}.` : ` इसे आमतौर पर ${department.hi} देखता है।`;
  const reply =
    lang === 'en'
      ? `${many ? `There are ${found.length} complaints from this number. Here is the newest. ` : ''}Complaint ${ref}, filed on ${date}. ${NOW[t.status].en}${after ?? `${handled} Would you like to file a new complaint?`}`
      : `${many ? `इस नंबर से ${found.length} शिकायतें हैं, सबसे नई के बारे में बताती हूँ। ` : ''}शिकायत ${ref}, ${date} को दर्ज हुई थी। ${NOW[t.status].hi}${after ?? `${handled} क्या कोई नई शिकायत दर्ज करनी है?`}`;
  return { reply, lookup: { reference: t.reference, status: t.status, department, filedAt: t.createdAt.toISOString(), count: byPhone ? found.length : 1, proof } };
}

export const notFoundReply = (misses: number, lang: Lang) => (misses >= 1 ? GIVE_UP : NOT_FOUND)[lang];

/** "SUN-482113" -> "S U N 4 8 2 1 1 3", so the voice reads it letter by letter. */
export function spokenReference(reference: string, language: string): string {
  const spaced = reference.replace('-', ' ').split('').join(' ').replace(/\s+/g, ' ');
  return language.startsWith('en') ? `Your reference number is ${spaced}.` : `आपका reference number है ${spaced}.`;
}

// Common Hindi words as people type them in Latin letters.
const ROMAN_HINDI = /\b(?:hai|hain|ka|ki|ke|ko|mein|meri|mera|kya|hua|nahi|paas|se|aur)\b/i;

/** Before the conversation has a language, it is read from the words. */
export const languageOfText = (text: string): Lang => (/[\u0900-\u097f]/.test(text) || ROMAN_HINDI.test(text) ? 'hi' : 'en');

export const spokenCode = (reference: string) => reference.replace('-', ' ').split('').join(' ').replace(/\s+/g, ' ');
