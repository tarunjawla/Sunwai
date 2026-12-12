import { ServiceUnavailableException } from '@nestjs/common';
import { AssistantService } from './assistant.service.js';
import type { DomainFields } from './domain.js';

const fields: DomainFields = {
  category: 'roads', description: 'Big pothole', location: 'Shiv Mandir', city: 'Jaipur',
  pincode: null, urgency: 'high', name: null, phone: '9876543210',
};
const yes = { fields, stage: 'confirmed', reply: 'It is registered.', reply_language: 'en-IN' };

function setup(convo: object = {}) {
  const row = { id: 'c1', turns: [], fields, stage: 'confirming', language: 'en-IN', ticketId: null, save: vi.fn(), ...convo };
  const llm = { runTurn: vi.fn().mockResolvedValue(yes) };
  const tickets = {
    create: vi.fn(async (f: DomainFields) => ({ id: 't-new', reference: 'SUN-222222', fields: f })),
    get: vi.fn(async () => ({ id: 't-old', reference: 'SUN-111111', fields })),
  };
  const sarvam = { synthesizeSentences: vi.fn().mockResolvedValue([Buffer.from('a')]), ttsMimeType: 'audio/mpeg' };
  const service = new AssistantService({ findByPk: async () => row } as never, llm as never, sarvam as never, tickets as never);
  return { row, llm, tickets, sarvam, say: (text: string) => service.turn('c1', text) };
}

describe('AssistantService', () => {
  it('files once the caller agrees to the read-back', async () => {
    const t = setup();
    expect((await t.say('yes')).ticket?.reference).toBe('SUN-222222');
    expect(t.tickets.create).toHaveBeenCalledOnce();
  });

  it('recovers when the AI fails once', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValueOnce(new Error('timeout'));
    expect((await t.say('yes')).ticket).not.toBeNull();
  });

  it('asks the caller to repeat when the AI fails twice, and keeps everything said so far', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValue(new Error('overloaded'));
    const res = await t.say('yes');
    expect(res).toMatchObject({ stage: 'confirming', fields, ticket: null, replyLanguage: 'en-IN' });
    expect(res.reply).toContain('say it again');
    expect(res.audio).toHaveLength(1);
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('still reports a missing key as a setup problem', async () => {
    const t = setup();
    t.llm.runTurn.mockRejectedValue(new ServiceUnavailableException('AI key not set'));
    await expect(t.say('yes')).rejects.toThrow('AI key not set');
  });

  it('replies in text when the voice fails', async () => {
    const t = setup();
    t.sarvam.synthesizeSentences.mockRejectedValue(new Error('down'));
    expect(await t.say('yes')).toMatchObject({ audio: [], ticket: { reference: 'SUN-222222' } });
  });

  it('files a second, different complaint in the same conversation', async () => {
    const t = setup({ ticketId: 't-old' });
    t.llm.runTurn.mockResolvedValue({ ...yes, fields: { ...fields, category: 'garbage', description: 'Garbage pile' } });
    expect((await t.say('yes')).ticket?.reference).toBe('SUN-222222');
  });

  it('gives the same reference when the same complaint is confirmed again', async () => {
    const t = setup({ ticketId: 't-old' });
    expect((await t.say('yes')).ticket?.reference).toBe('SUN-111111');
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('files nothing more when the caller just says thank you afterwards', async () => {
    const t = setup({ stage: 'confirmed', ticketId: 't-old' });
    expect((await t.say('thank you')).ticket).toBeNull();
    expect(t.tickets.create).not.toHaveBeenCalled();
  });
});
