import { checkTurn, numbersDisagree } from './filing-checks.js';
import type { DomainFields } from './domain.js';
import type { TurnResult } from './llm.service.js';

const full: DomainFields = {
  category: 'roads',
  description: 'सड़क पर बड़ा गड्ढा है।', summary_en: 'Pothole on the main road',
  location: 'Shiv Mandir, Malviya Nagar',
  city: 'Jaipur',
  pincode: null,
  road_type: 'local',
  urgency: 'high',
  name: null,
  phone: '9876543210',
};
const turn = (over: Partial<TurnResult> = {}, fields: Partial<DomainFields> = {}): TurnResult => ({
  fields: { ...full, ...fields },
  stage: 'confirmed',
  reply: 'धन्यवाद, आपकी शिकायत दर्ज हो गई है।',
  reply_language: 'hi-IN',
  ...over,
});
const readBackDone = { stage: 'confirming' as const, fields: full };

describe('checkTurn', () => {
  it('lets a complete complaint through after a read-back', () => {
    expect(checkTurn(readBackDone, turn())).toEqual(turn());
  });

  it.each(['category', 'description', 'location', 'city', 'phone'] as const)('refuses to file without %s', (field) => {
    const out = checkTurn(readBackDone, turn({}, { [field]: null }));
    expect(out.stage).toBe('collecting');
    expect(out.reply).not.toContain('दर्ज');
  });

  it('treats blank details as missing', () => {
    expect(checkTurn(readBackDone, turn({}, { city: '  ' })).stage).toBe('collecting');
  });

  it.each(['98765', '1234567890', '98765432101'])('asks again for the invalid mobile %s', (phone) => {
    const out = checkTurn({ stage: 'collecting', fields: {} }, turn({ stage: 'confirming' }, { phone }));
    expect(out).toMatchObject({ stage: 'collecting', fields: { phone: null } });
    expect(out.reply).toContain('दस अंक');
  });

  it.each(['3020', '012345'])('drops the invalid PIN code %s without asking again', (pincode) => {
    const out = checkTurn({ stage: 'collecting', fields: {} }, turn({ stage: 'confirming' }, { pincode }));
    expect(out.fields.pincode).toBeNull();
    expect(out.reply).not.toMatch(/PIN|पिन/);
  });

  it('asks once what kind of road it is, then files without it', () => {
    const asked = checkTurn({ stage: 'collecting', fields: {} }, turn({ stage: 'confirming' }, { road_type: null }));
    expect(asked).toMatchObject({ stage: 'collecting', fields: { road_type: 'unknown' } });
    expect(asked.reply).toContain('हाईवे');
    expect(checkTurn(asked, turn({ stage: 'confirming' }, { road_type: 'unknown' })).stage).toBe('confirming');
  });

  it('does not ask about the road for other problems', () => {
    const t = turn({ stage: 'confirming' }, { category: 'garbage', road_type: null });
    expect(checkTurn({ stage: 'collecting', fields: {} }, t).stage).toBe('confirming');
  });

  it('saves a number said with +91 as ten digits', () => {
    expect(checkTurn(readBackDone, turn({}, { phone: '+91 98765 43210' }))).toMatchObject({
      stage: 'confirmed',
      fields: { phone: '9876543210' },
    });
  });

  it('reads the details back if the AI tries to skip that step', () => {
    const out = checkTurn({ stage: 'collecting', fields: full }, turn({ reply_language: 'en-IN' }));
    expect(out.stage).toBe('confirming');
    expect(out.reply).toContain('{phone}');
    expect(out.reply).toContain('Jaipur');
  });

  it.each([{ phone: '9123456789' }, { pincode: '302017' }])('reads back again when a number changes with the yes: %o', (change) => {
    const out = checkTurn(readBackDone, turn({}, change));
    expect(out.stage).toBe('confirming');
    expect(out.fields).toMatchObject(change);
  });

  it('adds the phone number to a read-back that leaves it out', () => {
    const out = checkTurn({ stage: 'collecting', fields: {} }, turn({ stage: 'confirming', reply: 'क्या ये सही है?' }));
    expect(out.reply).toContain('{phone}');
  });

  it('leaves a follow-up question during confirmation alone', () => {
    const t = turn({ stage: 'confirming', reply: 'जी, क्या ये जानकारी सही है?' });
    expect(checkTurn(readBackDone, t)).toEqual(t);
  });

  it('leaves collecting, cancelled and after-filing turns alone', () => {
    for (const stage of ['collecting', 'cancelled'] as const) {
      const t = turn({ stage }, { phone: null });
      expect(checkTurn(readBackDone, t)).toBe(t);
    }
    expect(checkTurn({ stage: 'confirmed', fields: full }, turn()).stage).toBe('confirmed');
  });

  describe('two readings of a phone number', () => {
    it('asks again only when both readings have a full number and they differ', () => {
      expect(numbersDisagree('मेरा नंबर 98765 43210 है', '9876543210')).toBe(false);
      expect(numbersDisagree('98765 43210', '98765 43270')).toBe(true);
      expect(numbersDisagree('+91 98765 43210', '09876543210')).toBe(false);
      expect(numbersDisagree('98765 43210', 'नौ आठ सात')).toBe(false);
      expect(numbersDisagree('98765 43210', undefined)).toBe(false);
      expect(numbersDisagree('हाँ सही है', '9876543210')).toBe(false);
    });
  });
});
