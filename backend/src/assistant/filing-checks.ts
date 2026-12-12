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
  phone: { hi: 'आपका दस अंकों का मोबाइल नंबर क्या है?', en: 'What is your ten digit mobile number?' },
};

const BAD_PHONE: Record<Lang, string> = {
  hi: 'ये मोबाइल नंबर सही नहीं लग रहा। कृपया पूरे दस अंक फिर से बताइए?',
  en: "That mobile number doesn't look right. Could you say all ten digits again?",
};

const BAD_PIN: Record<Lang, string> = {
  hi: 'पिन कोड छह अंकों का होता है। फिर से बताइए? नहीं पता तो कोई बात नहीं।',
  en: "A PIN code has six digits. Could you say it again? It's fine if you don't know it.",
};

const ASK_ROAD: Record<Lang, string> = {
  hi: 'ये सड़क हाईवे है, मुख्य सड़क है, या मोहल्ले की गली?',
  en: 'Is it a highway, a main road, or a street in a neighbourhood?',
};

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

  // Dropped, so someone who doesn't know the right one isn't asked forever.
  if (digitsOf(fields.pincode) && !/^[1-9]\d{5}$/.test(digitsOf(fields.pincode))) {
    return { ...turn, fields: { ...fields, pincode: null }, stage: 'collecting', reply: BAD_PIN[lang] };
  }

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
