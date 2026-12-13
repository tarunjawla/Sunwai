import { describe, expect, it } from 'vitest';
import { spokenDigits } from '../assistant.service.js';
import { departmentName, departmentOf } from '../departments.js';
import type { DomainFields } from '../domain.js';
import { checkTurn } from '../filing-checks.js';
import type { TurnResult } from '../llm.service.js';
import { isPlainYes } from '../quick-yes.js';
import { languageOfText, statusReply, verdictOn, type FoundTicket } from '../status-lookup.js';
import { LANGS, LANGUAGE_CODES, WORDING, codeOf, langOf, saysAny, scriptLang, type Lang, type Wording } from './index.js';

/** Every sentence a language has, with made-up details filled in. */
function sentences(w: Wording): string[] {
  return [
    ...Object.values(w.ask),
    w.badPhone,
    w.askRoad,
    w.heardTwoWays,
    w.sayAgain,
    w.readBack('problem', 'place'),
    w.filed,
    w.gettingLocation,
    w.openingMap,
    w.statusAsk,
    w.notFound,
    w.giveUp,
    ...Object.values(w.now),
    w.verify,
    w.proof,
    w.reopened,
    w.confirmed,
    w.manyFromNumber(3),
    w.complaintFiledOn('S U N 1', '13 December'),
    w.handledBy('PWD'),
    w.newComplaint,
    w.reference('S U N 1'),
    w.others(1),
    w.others(4),
    ...Object.values(w.departments),
    ...Object.values(w.sms).map((message) => message('SUN-123456')),
  ];
}

// Marathi is written in Devanagari, which is read as Hindi; English has no script of its own here.
const scriptOfLang = (lang: Lang): Lang | null => (lang === 'mr' ? 'hi' : lang === 'en' ? null : lang);

describe('wording in every language', () => {
  it('has a code for each language', () => {
    expect(LANGS.map(codeOf)).toEqual([...LANGUAGE_CODES]);
  });

  it.each(LANGS)('%s: every sentence is filled in and written in its own script', (lang) => {
    const all = sentences(WORDING[lang]);
    for (const sentence of all) {
      expect(sentence.trim()).not.toBe('');
      expect(sentence).not.toContain('undefined');
    }
    // A sentence copied from another language and left untranslated would show up here.
    for (const sentence of all.filter((s) => !/^(Not decided|Nagar Nigam)$/.test(s))) {
      expect(scriptLang(sentence), sentence).toBe(scriptOfLang(lang));
    }
  });

  it.each(LANGS)('%s: has ten different digit words', (lang) => {
    expect(new Set(WORDING[lang].digits).size).toBe(10);
  });

  it.each(LANGS)('%s: the read-back says the problem, the place and the number, once each', (lang) => {
    const said = WORDING[lang].readBack('PROBLEM', 'PLACE');
    for (const part of ['PROBLEM', 'PLACE', '{phone}']) expect(said.split(part)).toHaveLength(2);
  });

  it.each(LANGS)('%s: sentences that join others keep their spacing', (lang) => {
    expect(WORDING[lang].proof.startsWith(' ')).toBe(true);
    expect(WORDING[lang].manyFromNumber(2).endsWith(' ')).toBe(true);
  });

  it.each(LANGS)('%s: a word for yes is never also a word for no', (lang) => {
    const { yes, no } = WORDING[lang];
    expect(yes.filter((word) => no.includes(word))).toEqual([]);
    for (const word of yes) expect(isPlainYes(`${word}.`)).toBe(true);
  });
});

describe('langOf', () => {
  it('reads the language from a code', () => {
    expect(langOf('kn-IN')).toBe('kn');
    expect(langOf('en-IN')).toBe('en');
  });

  it("knows Odia by both of Sarvam's codes", () => {
    expect(langOf('od-IN')).toBe('od');
    expect(langOf('or-IN')).toBe('od');
  });

  it('falls back to Hindi', () => {
    for (const code of [null, undefined, '', 'fr-FR', 'auto']) expect(langOf(code)).toBe('hi');
  });
});

describe('a complaint in Kannada', () => {
  const full: DomainFields = {
    category: 'streetlight',
    description: 'ನಮ್ಮ ಬೀದಿಯ street light ನಾಲ್ಕು ದಿನಗಳಿಂದ ಆಫ್ ಆಗಿದೆ.',
    summary_en: 'Streetlight off for four days',
    location: 'ಜಯನಗರ 4th block',
    city: 'Bengaluru',
    pincode: null,
    road_type: null,
    urgency: 'medium',
    name: null,
    phone: '9811122233',
  };
  const turn = (over: Partial<TurnResult> = {}, fields: Partial<DomainFields> = {}): TurnResult => ({
    fields: { ...full, ...fields },
    stage: 'confirming',
    reply: 'ಸರಿ.',
    reply_language: 'kn-IN',
    ...over,
  });

  it('is asked for a missing number in Kannada', () => {
    const out = checkTurn({ stage: 'collecting', fields: {} }, turn({}, { phone: null }));
    expect(out.stage).toBe('collecting');
    expect(out.reply).toBe(WORDING.kn.ask.phone);
  });

  it('is read back in Kannada, with the number left for code to spell out', () => {
    const out = checkTurn({ stage: 'collecting', fields: {} }, turn());
    expect(out.stage).toBe('confirming');
    expect(out.reply).toContain('ಜಯನಗರ 4th block, Bengaluru');
    expect(out.reply).toContain('{phone}');
    expect(scriptLang(out.reply)).toBe('kn');
  });

  it('has its number spelled out in Kannada, in two groups of five', () => {
    expect(spokenDigits('9811122233', 'kn-IN')).toBe('ಒಂಬತ್ತು ಎಂಟು ಒಂದು ಒಂದು ಒಂದು, ಎರಡು ಎರಡು ಎರಡು ಮೂರು ಮೂರು');
  });

  it('is filed on a plain yes, but not on a yes with a change', () => {
    expect(isPlainYes('ಹೌದು.')).toBe(true);
    expect(isPlainYes('ಹೌದು, ಸರಿಯಾಗಿದೆ')).toBe(true);
    expect(isPlainYes('ಹೌದು, ಆದರೆ ನಂಬರ್ ಬದಲಿಸಬೇಕು')).toBe(false);
    expect(isPlainYes('ಇಲ್ಲ')).toBe(false);
  });

  it('gets the local department by the name people use, and others in Kannada', () => {
    expect(departmentName(departmentOf({ category: 'electricity', city: 'Bengaluru' }), 'kn')).toBe('BESCOM');
    expect(departmentName(departmentOf({ category: 'water', city: 'Mysuru' }), 'kn')).toBe(WORDING.kn.departments.water);
    expect(departmentName(departmentOf({ category: 'roads', road_type: 'highway', city: 'Mysuru' }), 'kn')).toBe('NHAI');
    expect(departmentName(departmentOf({ category: 'water', city: 'Mysuru' }), 'hi')).toBe('जल विभाग');
    expect(departmentName(departmentOf({ category: 'water', city: 'Jaipur' }), 'en')).toBe('PHED');
  });
});

describe('a status answer in another language', () => {
  const found = (status: FoundTicket['status']): FoundTicket[] => [
    { reference: 'SUN-482113', status, fields: { category: 'water', city: 'Chennai' } as FoundTicket['fields'], createdAt: new Date('2026-12-05T06:00:00Z') },
  ];

  it('gives the number, the date in Latin digits and the status, in Tamil', () => {
    const { reply } = statusReply(found('in_progress'), false, 'ta');
    expect(reply).toContain('S U N 4 8 2 1 1 3');
    expect(reply).toMatch(/\b5\b/);
    expect(reply).toContain(WORDING.ta.now.in_progress);
    expect(reply.endsWith(WORDING.ta.newComplaint)).toBe(true);
  });

  it('asks a Bengali caller whether it is really fixed, and understands the answer', () => {
    const { reply } = statusReply(found('resolved'), false, 'bn');
    expect(reply.endsWith(WORDING.bn.verify)).toBe(true);
    expect(verdictOn(reply, 'না, ঠিক হয়নি')).toEqual({ reference: 'SUN-482113', fixed: false });
    expect(verdictOn(reply, 'হ্যাঁ')).toEqual({ reference: 'SUN-482113', fixed: true });
    expect(verdictOn(reply, 'আমার একটা নতুন অভিযোগ আছে')).toBeNull();
  });

  it('matches yes and no as whole words only', () => {
    expect(saysAny('ಸರಿಯಾಗಿಲ್ಲ', WORDING.kn.yes)).toBe(false);
    expect(saysAny('ಹೌದು, ಸರಿ.', WORDING.kn.yes)).toBe(true);
  });
});

describe('languageOfText', () => {
  it('reads the language from the letters before a conversation has one', () => {
    expect(languageOfText('ನಮ್ಮ ಬೀದಿಯ ಲೈಟ್ ಆಫ್ ಆಗಿದೆ')).toBe('kn');
    expect(languageOfText('எங்கள் தெரு விளக்கு')).toBe('ta');
    expect(languageOfText('मेरी शिकायत का क्या हुआ')).toBe('hi');
    expect(languageOfText('meri shikayat ka kya hua')).toBe('hi');
    expect(languageOfText('what happened to my complaint')).toBe('en');
  });
});
