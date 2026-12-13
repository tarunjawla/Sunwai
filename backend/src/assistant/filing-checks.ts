import { normalizeIndianMobile } from '../common/phone.js';
import type { Stage } from './conversation.model.js';
import { REQUIRED_FIELDS, type DomainFields } from './domain.js';
import type { TurnResult } from './llm.service.js';
import { WORDING, inEvery, langOf, type Lang } from './wording/index.js';

export { langOf };

/**
 * Checks made in code before anything is filed, so a complaint never depends on
 * the AI alone. The AI proposes a stage; these rules decide if it is allowed.
 */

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

export const askNumberAgain = (language: string | null | undefined) => WORDING[langOf(language)].heardTwoWays;

/** Played when the AI can't be reached. The conversation is kept, so nothing said so far is lost. */
export const SAY_AGAIN = inEvery((wording) => wording.sayAgain);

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
  const wording = WORDING[lang];
  const phone = normalizeIndianMobile(turn.fields.phone ?? '');
  const fields = { ...turn.fields, phone };

  const missing = REQUIRED_FIELDS.find((f) => !fields[f]?.trim());
  if (missing) {
    const badPhone = missing === 'phone' && turn.fields.phone;
    return { ...turn, fields, stage: 'collecting', reply: badPhone ? wording.badPhone : wording.ask[missing as keyof typeof wording.ask] };
  }

  // It decides the department. Marked unknown while asking, so it is only ever asked once.
  if (fields.category === 'roads' && !fields.road_type) {
    return { ...turn, fields: { ...fields, road_type: 'unknown' }, stage: 'collecting', reply: wording.askRoad };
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
  return WORDING[lang].readBack(problem, place);
}
