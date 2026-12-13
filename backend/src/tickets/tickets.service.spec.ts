import { UniqueConstraintError } from 'sequelize';
import { TicketsService } from './tickets.service.js';

function setup() {
  const ticket = { id: 't1', reference: 'SUN-111111', status: 'open', phone: '9876543210', language: 'en-IN', fields: { category: 'roads', road_type: 'main', city: 'Jaipur' }, update: vi.fn() };
  ticket.update.mockImplementation(async (changes: object) => Object.assign(ticket, changes));
  const tickets = {
    create: vi.fn(async (row: object) => row),
    findOne: async () => ticket,
    findAll: vi.fn(async () => [] as object[]),
    sequelize: { escape: (v: string) => `'${v}'`, transaction: (...args: unknown[]) => (args.at(-1) as (t: object) => unknown)({}) },
  };
  const events = { create: vi.fn() };
  const photos = { findOne: vi.fn(async () => null as object | null) };
  const notify = { send: vi.fn().mockResolvedValue({ channel: 'sms', ok: true }) };
  return { ticket, tickets, events, photos, notify, service: new TicketsService(tickets as never, events as never, photos as never, {} as never, notify as never) };
}

describe('TicketsService', () => {
  it('picks another reference when one is taken', async () => {
    const t = setup();
    t.tickets.create.mockRejectedValueOnce(new UniqueConstraintError({}));
    const made = await t.service.create({ phone: '9876543210' } as never, 'en-IN', 'c1');
    expect(made.reference).toMatch(/^SUN-\d{6}$/);
    expect(t.tickets.create).toHaveBeenCalledTimes(2);
  });

  it("links the caller's photo when one was added before filing", async () => {
    const t = setup();
    t.photos.findOne.mockResolvedValueOnce({ id: 'p1' });
    const made = await t.service.create({ phone: '9876543210' } as never, 'en-IN', 'c1');
    expect(made.photoUrl).toBe(`/tickets/${made.id}/photo`);
  });

  it('joins an open complaint about the same spot', async () => {
    const t = setup();
    const near = { category: 'roads', city: 'Jaipur', geo: { lat: 26.85, lng: 75.8156, accuracy: 10 } };
    t.tickets.findAll.mockResolvedValueOnce([{ reference: 'SUN-200000', fields: { ...near, groupOf: 'SUN-100000' } }]);
    const made = await t.service.create({ ...near, geo: { lat: 26.8505, lng: 75.8156, accuracy: 20 } } as never, 'hi-IN', 'c1');
    expect(made.fields.groupOf).toBe('SUN-100000');
  });

  it('passes on other database errors', async () => {
    const t = setup();
    t.tickets.create.mockRejectedValue(new Error('disk full'));
    await expect(t.service.create({} as never, null, 'c1')).rejects.toThrow('disk full');
    expect(t.tickets.create).toHaveBeenCalledOnce();
  });

  it('keeps the new status and records it when the message fails', async () => {
    const t = setup();
    t.notify.send.mockResolvedValue({ channel: 'sms', ok: false, detail: 'Could not connect' });
    const res = await t.service.updateStatus('t1', 'resolved', true);
    expect(res).toMatchObject({ ticket: { status: 'resolved' }, notification: { ok: false } });
    expect(t.events.create.mock.calls.map(([e]) => [e.kind, e.ok])).toEqual([['status', undefined], ['message', false]]);
  });

  it('sends nothing when the status did not change', async () => {
    const t = setup();
    await t.service.updateStatus('t1', 'open', true);
    expect(t.notify.send).not.toHaveBeenCalled();
  });

  it('files with the department that handles it', async () => {
    const t = setup();
    await t.service.create({ category: 'roads', road_type: 'highway' } as never, 'en-IN', 'c1');
    expect(t.tickets.create.mock.calls[0][0]).toMatchObject({ fields: { department: 'nhai' } });
  });

  it('lets an official correct the department, and records it once', async () => {
    const t = setup();
    expect(await t.service.changeDepartment('t1', 'municipal')).toMatchObject({ department: { en: 'Jaipur Nagar Nigam' } });
    await t.service.changeDepartment('t1', 'municipal');
    expect(t.ticket.fields).toMatchObject({ department: 'municipal', city: 'Jaipur' });
    expect(t.events.create).toHaveBeenCalledOnce();
    expect(t.events.create.mock.calls[0][0]).toMatchObject({ kind: 'department', detail: 'Jaipur Nagar Nigam' });
  });

  it('can send the message again', async () => {
    const t = setup();
    expect((await t.service.resendMessage('t1')).notification).toMatchObject({ ok: true });
    expect(t.notify.send.mock.calls[0][1]).toContain('SUN-111111');
  });
});
