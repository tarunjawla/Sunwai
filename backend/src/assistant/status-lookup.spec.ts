import { referenceIn, statusQuery, statusReply, verdictOn, waitingForNumber, STATUS_ASK, notFoundReply } from './status-lookup.js';

const free = { awaiting: false, free: true };
const busy = { awaiting: false, free: false };

describe('status lookup', () => {
  it.each(['SUN-817770', 'S U N 8 1 7 7 7 0', 'S.U.N. 817770', 'sun 817 770', 'एस यू एन 817770'])('reads the reference in "%s"', (said) => {
    expect(referenceIn(said)).toBe('SUN-817770');
  });

  it('recognises a status question, by reference or by phone', () => {
    expect(statusQuery('मेरी शिकायत SUN 817770 का क्या हुआ?', free)).toEqual({ reference: 'SUN-817770' });
    expect(statusQuery('What is the status of my complaint? My number is 98765 43210', free)).toEqual({ phone: '9876543210' });
    expect(statusQuery('मेरी शिकायत का क्या हुआ?', free)).toBe('ask');
    expect(statusQuery('What happened to my complaint?', free)).toBe('ask');
    expect(statusQuery('What happened to my complaint SUN-817770?', free)).toEqual({ reference: 'SUN-817770' });
  });

  it('never mistakes a new complaint for a status question', () => {
    expect(statusQuery('सड़क पर गड्ढा है, तीन दिन से कोई update नहीं', free)).toBeNull();
    expect(statusQuery('मेरा नंबर 9876543210 है', busy)).toBeNull();
    expect(statusQuery('मेरी शिकायत का क्या हुआ?', busy)).toBeNull();
  });

  it('takes a bare number once it has asked for one', () => {
    const asked = waitingForNumber(STATUS_ASK.hi);
    expect(asked).toEqual({ awaiting: true, misses: 0 });
    expect(statusQuery('9876543210', { ...asked, free: true })).toEqual({ phone: '9876543210' });
    expect(statusQuery('पता नहीं', { ...asked, free: true })).toEqual({ nothing: true });
    expect(waitingForNumber(notFoundReply(0, 'hi'))).toEqual({ awaiting: true, misses: 1 });
    expect(waitingForNumber(notFoundReply(1, 'hi')).awaiting).toBe(false);
  });

  it('says the status, department and date, but never the place or phone', () => {
    const t = (reference: string, status: 'open' | 'in_progress', day: number) => ({
      reference, status, createdAt: new Date(Date.UTC(2026, 11, day, 6)),
      fields: { category: 'roads', road_type: 'main', location: 'शिव मंदिर', city: 'Jaipur', phone: '9876543210' } as never,
    });
    const { reply, lookup } = statusReply([t('SUN-222222', 'in_progress', 13), t('SUN-111111', 'open', 2)], true, 'hi');
    expect(reply).toContain('इस नंबर से 2 शिकायतें');
    expect(reply).toContain('S U N 2 2 2 2 2 2');
    expect(reply).toContain('काम चल रहा है');
    expect(reply).toContain('PWD');
    expect(reply).toMatch(/13 दिसंबर/);
    expect(reply).not.toMatch(/शिव मंदिर|9876|नौ आठ/);
    expect(lookup).toMatchObject({ reference: 'SUN-222222', status: 'in_progress', count: 2 });
    expect(statusReply([t('SUN-111111', 'open', 2)], false, 'en').reply).toMatch(/^Complaint S U N 1 1 1 1 1 1, filed on 2 December\. It hasn't been picked up yet\./);
  });

  it('after "fixed", asks whether it really is, and reads the answer', () => {
    const fixed = { reference: 'SUN-333333', status: 'resolved' as const, createdAt: new Date(Date.UTC(2026, 11, 13, 6)), fields: { category: 'roads', proofAt: '2026-12-13' } as never };
    const { reply, lookup } = statusReply([fixed], false, 'hi');
    expect(reply).toContain('ठीक कर दी गई');
    expect(reply).toContain('फ़ोटो');
    expect(lookup.proof).toBe(true);
    expect(verdictOn(reply, 'नहीं हुआ, अभी भी वैसा ही है')).toEqual({ reference: 'SUN-333333', fixed: false });
    expect(verdictOn(reply, 'हाँ ठीक हो गया')).toEqual({ reference: 'SUN-333333', fixed: true });
    expect(verdictOn(reply, 'एक नई शिकायत करनी है')).toBeNull();
    expect(verdictOn('ये सड़क हाईवे है?', 'नहीं')).toBeNull();
  });
});
