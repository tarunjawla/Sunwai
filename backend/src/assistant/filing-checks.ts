import { normalizeIndianMobile } from '../common/phone.js';
import type { Stage } from './conversation.model.js';
import { REQUIRED_FIELDS, type DomainFields } from './domain.js';
import type { TurnResult } from './llm.service.js';

/**
 * Checks made in code before anything is filed, so a complaint never depends on
 * the AI alone. The AI proposes a stage; these rules decide if it is allowed.
 */

type Lang = 'hi' | 'en';

const ASK: Record<string, Record<Lang, string>> = {
  category: { hi: 'ये किस चीज़ की समस्या है, जैसे सड़क, पानी या बिजली?', en: 'What is the problem about, for example roads, water or electricity?' },
  description: { hi: 'समस्या क्या है, थोड़ा बताइए?', en: 'What exactly is the problem?' },
  location: { hi: 'ये समस्या ठीक किस जगह पर है?', en: 'Where exactly is the problem?' },
  city: { hi: 'ये जगह किस शहर में है?', en: 'Which city is this in?' },
  phone: { hi: 'आपका दस अंकों का मोबाइल नंबर क्या है? ये सिर्फ़ अधिकारियों को दिखेगा।', en: 'What is your ten digit mobile number? Only officials will see it.' },
};

const BAD_PHONE: Record<Lang, string> = {
  hi: 'ये मोबाइल नंबर सही नहीं लग रहा। कृपया पूरे दस अंक फिर से बताइए?',
  en: "That mobile number doesn't look right. Could you say all ten digits again?",
};

const ASK_ROAD: Record<Lang, string> = {
  hi: 'ये सड़क हाईवे है, मुख्य सड़क है, या मोहल्ले की गली?',
  en: 'Is it a highway, a main road, or a street in a neighbourhood?',
};

const HEARD_TWO_WAYS: Record<Lang, string> = {
  hi: 'मुझे आपका नंबर दो तरह से सुनाई दिया, इसलिए पक्का करना है। कृपया दसों अंक धीरे-धीरे फिर से बोलिए।',
  en: 'I heard your number two different ways, so I want to be sure. Please say all ten digits again, slowly.',
};

/** Every 10-digit Indian mobile number in what was heard. */
function mobilesIn(text: string): string[] {
  const runs = text.replace(/(\d)[\s,.-]+(?=\d)/g, '$1').match(/\+?\d{10,13}/g) ?? [];
  return runs.map((r) => normalizeIndianMobile(r)).filter((n): n is string => Boolean(n));
}

/**
 * The same recording read two ways (live, and again in "transcribe" mode). If both
 * contain a full mobile number and they differ, the caller is asked again: a wrong
 * number is the one mistake that makes a complaint useless, so it is never guessed.
 */
export function numbersDisagree(heard: string, heardAgain: string | undefined): boolean {
  if (!heardAgain) return false;
  const [a] = mobilesIn(heard);
  const [b] = mobilesIn(heardAgain);
  return Boolean(a && b && a !== b);
}

export const askNumberAgain = (language: string | null | undefined) => HEARD_TWO_WAYS[langOf(language)];

/** Played when the AI can't be reached. The conversation is kept, so nothing said so far is lost. */
export const SAY_AGAIN: Record<Lang, string> = {
  hi: 'माफ़ कीजिए, मुझे ठीक से सुनाई नहीं दिया। क्या आप फिर से बता सकते हैं?',
  en: "Sorry, I didn't catch that. Could you please say it again?",
};

export const langOf = (language: string | null | undefined): Lang => (language?.startsWith('en') ? 'en' : 'hi');

const digitsOf = (value: string | null | undefined) => (value ?? '').replace(/\D/g, '');

/**
 * Returns the turn unchanged if it is safe, or a corrected one that asks for
 * what is missing. `before` is the conversation as it was when the user spoke;
 * in the "confirming" stage, its fields are what was read back to them.
 */
export function checkTurn(
  before: { stage: Stage; fields: Partial<DomainFields> },
  turn: TurnResult,
): TurnResult {
  if (turn.stage !== 'confirming' && turn.stage !== 'confirmed') return turn;
  // Already filed: "thank you" and similar, not a new filing.
  if (before.stage === 'confirmed' && turn.stage === 'confirmed') return turn;

  const lang = langOf(turn.reply_language);
  const phone = normalizeIndianMobile(turn.fields.phone ?? '');
  const fields = { ...turn.fields, phone };

  const missing = REQUIRED_FIELDS.find((f) => !fields[f]?.trim());
  if (missing) {
    const badPhone = missing === 'phone' && turn.fields.phone;
    return { ...turn, fields, stage: 'collecting', reply: badPhone ? BAD_PHONE[lang] : ASK[missing][lang] };
  }

  // It decides the department. Marked unknown while asking, so it is only ever asked once.
  if (fields.category === 'roads' && !fields.road_type) {
    return { ...turn, fields: { ...fields, road_type: 'unknown' }, stage: 'collecting', reply: ASK_ROAD[lang] };
  }

  // Optional and never asked for, so one that can't be right is dropped instead of asked again.
  if (digitsOf(fields.pincode) && !/^[1-9]\d{5}$/.test(digitsOf(fields.pincode))) fields.pincode = null;

  // The numbers must be the ones the user heard, or they need to hear them again.
  const heard =
    before.stage === 'confirming' &&
    digitsOf(before.fields.phone) === phone &&
    digitsOf(before.fields.pincode) === digitsOf(fields.pincode);

  if (turn.stage === 'confirmed' && !heard) {
    return { ...turn, fields, stage: 'confirming', reply: readBack(fields, lang) };
  }
  // A first read-back, or one after a changed number, has to include the phone number.
  if (turn.stage === 'confirming' && !heard && !turn.reply.includes('{phone}')) {
    return { ...turn, fields, reply: readBack(fields, lang) };
  }
  return { ...turn, fields };
}

function readBack(f: DomainFields, lang: Lang): string {
  const problem = f.description!.trim().replace(/[।.!?\s]+$/, '');
  const pin = digitsOf(f.pincode).split('').join(' ');
  const place = `${f.location}, ${f.city}${pin && `, PIN code ${pin}`}`;
  return lang === 'en'
    ? `Let me read it back. ${problem}. Location: ${place}. Your number is {phone}. Is that correct?`
    : `मैं एक बार दोहरा देती हूँ। ${problem}। जगह: ${place}। आपका नंबर {phone} है। क्या ये सही है?`;
}
