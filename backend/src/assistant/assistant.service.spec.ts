import { ServiceUnavailableException } from '@nestjs/common';
import { AssistantService } from './assistant.service.js';
import type { DomainFields } from './domain.js';

const fields: DomainFields = {
  category: 'roads', description: 'Big pothole', summary_en: 'Pothole on the main road', location: 'Shiv Mandir', city: 'Jaipur',
  pincode: null, road_type: 'highway', urgency: 'high', name: null, phone: '9876543210',
};
const yes = { fields, stage: 'confirmed', reply: 'It is registered.', reply_language: 'en-IN' };

function setup(convo: object = {}) {
  const row = { id: 'c1', turns: [], fields, stage: 'confirming', language: 'en-IN', ticketId: null, updatedAt: new Date(), ...convo, update: vi.fn() };
  row.update.mockImplementation(async (changes: object) => Object.assign(row, changes));
  const llm = { runTurn: vi.fn().mockResolvedValue(yes) };
  const tickets = {
    create: vi.fn(async (f: DomainFields) => ({ id: 't-new', reference: 'SUN-222222', fields: f })),
    get: vi.fn(async () => ({ id: 't-old', reference: 'SUN-111111', fields })),
    groupSize: vi.fn(async () => 1),
  };
  const sarvam = { synthesizeSentences: vi.fn().mockResolvedValue([Buffer.from('a')]), ttsMimeType: 'audio/mpeg' };
  const receipts = new Map<string, object>();
  const receiptModel = {
    findByPk: async (id: string) => receipts.get(id) ?? null,
    create: async (r: { turnId: string }) => receipts.set(r.turnId, r),
  };
  const sequelize = { transaction: (work: (t: object) => unknown) => work({}) };
  const service = new AssistantService({ findByPk: async () => row, sequelize } as never, receiptModel as never, llm as never, sarvam as never, tickets as never, {} as never);
  return { row, llm, tickets, sarvam, service, say: (text: string, turnId?: string) => service.turn('c1', text, true, turnId) };
}

describe('AssistantService', () => {
  it('files once the caller agrees to the read-back', async () => {
    const t = setup();
    expect((await t.say('yes, all of it is right')).ticket?.reference).toBe('SUN-222222');
    expect(t.tickets.create).toHaveBeenCalledOnce();
  });

  it('tells the caller when others already reported the same spot', async () => {
    const t = setup();
    t.tickets.create.mockImplementationOnce(async (f: DomainFields) => ({ id: 't-new', reference: 'SUN-222222', fields: { ...f, groupOf: 'SUN-100000' } }));
    t.tickets.groupSize.mockResolvedValueOnce(4);
    const answer = await t.say('yes, all of it is right');
    expect(answer.ticket).toMatchObject({ others: 3 });
    expect(answer.reply).toContain('3 other people have already reported this spot');
  });

  it('asks for the number again, without the AI, when the two readings differ', async () => {
    const t = setup();
    const answer = await t.service.turn('c1', '98765 43210', false, undefined, '98765 43270');
    expect(answer.reply).toMatch(/दो तरह|two different ways/);
    expect(t.llm.runTurn).not.toHaveBeenCalled();
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('takes the phone\'s location when asked, without the AI', async () => {
    const t = setup();
    const answer = await t.say('मेरी current location use करें');
    expect(answer).toMatchObject({ action: 'gps', reply: expect.stringContaining('getting your location') });
    expect(t.llm.runTurn).not.toHaveBeenCalled();
    expect((await t.say('Open the map, I will drag the pin')).action).toBe('map');
  });

  it('files a plain yes to the read-back without asking the AI', async () => {
    const t = setup();
    const answer = await t.say('हाँ, सही है');
    expect(answer.ticket?.reference).toBe('SUN-222222');
    expect(answer.reply).toContain('Thank you, your complaint has been registered.');
    expect(t.llm.runTurn).not.toHaveBeenCalled();
  });

  it('names the department, but only once the complaint is complete', async () => {
    const t = setup();
    expect(await t.say('yes, all of it is right')).toMatchObject({ department: { key: 'nhai' }, reply: expect.stringContaining('usually handled by NHAI') });

    t.llm.runTurn.mockResolvedValue({ ...yes, stage: 'collecting' });
    expect((await t.say('one more')).department).toBeNull();
  });

  it('says nothing about a department it is not sure of', async () => {
    const t = setup();
    t.llm.runTurn.mockResolvedValue({ ...yes, fields: { ...fields, road_type: 'unknown' } });
    expect(await t.say('yes, all of it is right')).toMatchObject({ department: { key: 'undecided' }, reply: expect.not.stringContaining('handled by') });
  });

  it('recovers when the AI fails once', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValueOnce(new Error('timeout'));
    expect((await t.say('yes, all of it is right')).ticket).not.toBeNull();
  });

  it('asks the caller to repeat when the AI fails twice, and keeps everything said so far', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValue(new Error('overloaded'));
    const res = await t.say('yes, all of it is right');
    expect(res).toMatchObject({ stage: 'confirming', fields, ticket: null, replyLanguage: 'en-IN' });
    expect(res.reply).toContain('say it again');
    expect(res.audio).toHaveLength(1);
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('still reports a missing key as a setup problem', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValue(new ServiceUnavailableException('AI key not set'));
    await expect(t.say('yes, all of it is right')).rejects.toThrow('AI key not set');
  });

  it('replies in text when the voice fails', async () => {
    const t = setup();
    t.sarvam.synthesizeSentences.mockRejectedValue(new Error('down'));
    expect(await t.say('yes, all of it is right')).toMatchObject({ audio: [], ticket: { reference: 'SUN-222222' } });
  });

  it('files a second, different complaint in the same conversation', async () => {
    const t = setup({ ticketId: 't-old' });
    t.llm.runTurn.mockResolvedValue({ ...yes, fields: { ...fields, category: 'garbage', description: 'Garbage pile' } });
    expect((await t.say('yes, all of it is right')).ticket?.reference).toBe('SUN-222222');
  });

  it('gives the same reference when the same complaint is confirmed again', async () => {
    const t = setup({ ticketId: 't-old' });
    expect((await t.say('yes, all of it is right')).ticket?.reference).toBe('SUN-111111');
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('files nothing more when the caller just says thank you afterwards', async () => {
    const t = setup({ stage: 'confirmed', ticketId: 't-old' });
    expect((await t.say('thank you')).ticket).toBeNull();
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('gives the same answer, and files nothing new, when a lost reply is asked for again', async () => {
    const t = setup();
    const first = await t.say('yes, all of it is right', 'turn-1');
    const again = await t.say('yes, all of it is right', 'turn-1');
    expect(again).toMatchObject({ ticket: first.ticket, reply: first.reply, audio: first.audio });
    expect(t.llm.runTurn).toHaveBeenCalledOnce();
    expect(t.tickets.create).toHaveBeenCalledOnce();
  });

  it('files once when two yeses arrive at the same moment', async () => {
    const t = setup();
    const answers = await Promise.all([t.say('yes, all of it is right', 'turn-1'), t.say('yes, all of it is right', 'turn-2')]);
    expect(t.tickets.create).toHaveBeenCalledOnce();
    expect(answers.map((a) => a.ticket?.reference)).toEqual(['SUN-222222', undefined]);
  });

  it('gives a refreshed page the conversation back, but not an old one', async () => {
    const turns = [{ role: 'assistant', text: 'Your number is {phone}. Is that correct?' }];
    const t = setup({ turns });
    const back = await t.service.resume('c1');
    expect(back).toMatchObject({ stage: 'confirming', fields, ticket: null });
    expect(back.turns[0].text).toContain('nine eight seven six five, four three two one zero');

    const old = setup({ updatedAt: new Date(Date.now() - 31 * 60_000) });
    await expect(old.service.resume('c1')).rejects.toThrow('not found');
  });
});
