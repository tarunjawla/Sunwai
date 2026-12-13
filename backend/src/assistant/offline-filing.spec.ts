import { UnprocessableEntityException } from '@nestjs/common';
import {
  AssistantService,
  type OfflineRecording,
} from './assistant.service.js';
import type { FiledFields } from './departments.js';
import type { DomainFields } from './domain.js';
import { offlineFields } from './offline-filing.js';

const NOW = Date.parse('2026-12-13T08:00:00Z');
const none: DomainFields = {
  category: null,
  description: null,
  summary_en: null,
  location: null,
  city: null,
  pincode: null,
  road_type: null,
  urgency: null,
  name: null,
  phone: null,
};
const address = {
  road: 'Tonk Road',
  area: 'Malviya Nagar',
  ward: null,
  city: 'Jaipur',
  postcode: '302017',
};
const geo = { lat: 26.85, lng: 75.81, accuracy: 12, source: 'gps' as const };

describe('offlineFields', () => {
  it("keeps the caller's own words when the AI understood nothing", () => {
    const fields = offlineFields(none, { heard: 'यहाँ बहुत पानी भरा है' }, NOW);
    expect(fields).toMatchObject({
      category: 'other',
      description: 'यहाँ बहुत पानी भरा है',
      location: null,
      city: null,
      phone: null,
    });
    expect(fields.offline?.heard).toBe('यहाँ बहुत पानी भरा है');
  });

  it('takes the place from the phone only where the caller said none', () => {
    const silent = offlineFields(none, { heard: 'x', geo, address }, NOW);
    expect(silent).toMatchObject({
      location: 'Tonk Road, Malviya Nagar',
      city: 'Jaipur',
      pincode: '302017',
      geo: { lat: 26.85, address },
    });
    const spoken = offlineFields(
      { ...none, location: 'Shiv Mandir', city: 'Ajmer' },
      { heard: 'x', geo, address },
      NOW,
    );
    expect(spoken).toMatchObject({ location: 'Shiv Mandir', city: 'Ajmer' });
  });

  it("does not use the phone's location when the caller named a city far from it", () => {
    const said = { ...none, category: 'roads' as const, location: 'Shiv Mandir', city: 'Ajmer' };
    const ajmer = { lat: 26.45, lng: 74.64 };
    const away = offlineFields(said, { heard: 'x', geo, address, saidCityAt: ajmer }, NOW);
    expect(away).toMatchObject({ location: 'Shiv Mandir', city: 'Ajmer', pincode: null });
    expect(away.geo).toBeUndefined();
    expect(away.offline?.phoneWasIn).toBe('Jaipur');

    // Naming the city the phone is in, or one of its suburbs, keeps the pin.
    const there = offlineFields({ ...said, city: 'Jaipur' }, { heard: 'x', geo, address, saidCityAt: { lat: 26.91, lng: 75.79 } }, NOW);
    expect(there.geo).toMatchObject({ lat: 26.85 });
    expect(there.offline?.phoneWasIn).toBeUndefined();

    // The map couldn't place the city: the phone's location is kept, as before.
    expect(offlineFields(said, { heard: 'x', geo, address, saidCityAt: null }, NOW).geo).toMatchObject({ lat: 26.85 });
  });

  it('prefers a typed number, and drops one that is not a mobile number', () => {
    const said = { ...none, phone: '9811122233' };
    expect(
      offlineFields(said, { heard: 'x', phone: '98765 43210' }, NOW).phone,
    ).toBe('9876543210');
    expect(offlineFields(said, { heard: 'x', phone: '12345' }, NOW).phone).toBe(
      '9811122233',
    );
    expect(
      offlineFields(none, { heard: 'x', phone: '12345' }, NOW).phone,
    ).toBeNull();
  });

  it('leaves the kind of road for an official to decide', () => {
    expect(
      offlineFields({ ...none, category: 'roads' }, { heard: 'x' }, NOW)
        .road_type,
    ).toBe('unknown');
    expect(
      offlineFields(
        { ...none, category: 'roads', road_type: 'highway' },
        { heard: 'x' },
        NOW,
      ).road_type,
    ).toBe('highway');
    expect(
      offlineFields({ ...none, category: 'water' }, { heard: 'x' }, NOW)
        .road_type,
    ).toBeNull();
  });

  it('does not believe a phone clock in the future or long past', () => {
    const at = (recordedAt?: string) =>
      offlineFields(none, { heard: 'x', recordedAt }, NOW).offline?.recordedAt;
    expect(at('2026-12-13T07:40:00Z')).toBe('2026-12-13T07:40:00.000Z');
    // Not replaced by the time of filing, which is not when it was recorded.
    expect(at('2027-01-01T00:00:00Z')).toBeNull();
    expect(at('2026-11-01T00:00:00Z')).toBeNull();
    expect(at('yesterday')).toBeNull();
    expect(at()).toBeNull();
  });
});

function setup() {
  const conversations = new Map<
    string,
    { id: string; ticketId: string | null }
  >();
  const filed = new Map<
    string,
    { id: string; reference: string; fields: FiledFields }
  >();
  const understood = {
    ...none,
    category: 'roads' as const,
    description: 'बड़ा गड्ढा है',
    location: 'Shiv Mandir',
    city: 'Jaipur',
  };
  const llm = {
    understandRecording: vi
      .fn()
      .mockResolvedValue({
        fields: understood,
        stage: 'collecting',
        reply: 'ok',
        reply_language: 'hi-IN',
      }),
    checkPhoto: vi.fn().mockResolvedValue(null),
  };
  const sarvam = {
    hear: vi
      .fn()
      .mockResolvedValue({
        transcript: 'शिव मंदिर के पास बड़ा गड्ढा है',
        languageCode: 'hi-IN',
      }),
  };
  const tickets = {
    create: vi.fn(
      async (
        fields: FiledFields,
        _language: string | null,
        _conversationId: string,
      ) => {
        const ticket = {
          id: `t${filed.size + 1}`,
          reference: `SUN-10000${filed.size + 1}`,
          fields,
        };
        filed.set(ticket.id, ticket);
        return ticket;
      },
    ),
    get: vi.fn(async (id: string) => filed.get(id)),
    groupSize: vi.fn(async () => 1),
    savePhoto: vi.fn(),
    setPhotoCheck: vi.fn(),
  };
  const model = {
    findByPk: async (id: string) => conversations.get(id) ?? null,
    create: async (row: { id: string; ticketId: string }) =>
      conversations.set(row.id, row),
    sequelize: { transaction: (work: (t: object) => unknown) => work({}) },
  };
  const geocoder = { reverse: vi.fn().mockResolvedValue(address), search: vi.fn().mockResolvedValue({ lat: 26.91, lng: 75.79 }) };
  const service = new AssistantService(
    model as never,
    {} as never,
    llm as never,
    sarvam as never,
    tickets as never,
    geocoder as never,
  );
  const recording: OfflineRecording = {
    id: '0b0f6c1e-6a5c-4a52-9b0f-5c1f2f1d9a10',
    audio: Buffer.from('wav'),
    phone: '9876543210',
    geo,
  };
  return { service, recording, llm, sarvam, tickets, geocoder };
}

describe('AssistantService.fileOffline', () => {
  it("files the recording with the phone's place and number, marked as offline", async () => {
    const t = setup();
    const answer = await t.service.fileOffline(t.recording);
    expect(answer).toMatchObject({
      ticket: { reference: 'SUN-100001' },
      heard: 'शिव मंदिर के पास बड़ा गड्ढा है',
      fields: { city: 'Jaipur', phone: '9876543210' },
    });
    const [fields, language, conversationId] = t.tickets.create.mock.calls[0];
    expect(fields).toMatchObject({
      category: 'roads',
      road_type: 'unknown',
      pincode: '302017',
      geo: { lat: 26.85 },
      offline: { heard: 'शिव मंदिर के पास बड़ा गड्ढा है' },
    });
    expect(language).toBe('hi-IN');
    expect(conversationId).toBe(t.recording.id);
  });

  it('files one complaint when the phone sends the same recording twice', async () => {
    const t = setup();
    const [first, second] = await Promise.all([
      t.service.fileOffline(t.recording),
      t.service.fileOffline(t.recording),
    ]);
    expect(second.ticket.reference).toBe(first.ticket.reference);
    expect(t.tickets.create).toHaveBeenCalledOnce();
    expect(t.sarvam.hear).toHaveBeenCalledOnce();
  });

  it('gives a repeat of a grouped complaint the same answer, its group included', async () => {
    const t = setup();
    const first = await t.service.fileOffline(t.recording);
    t.tickets.get.mockResolvedValue({ id: first.ticket.id, reference: first.ticket.reference, fields: { groupOf: 'SUN-100000' } as FiledFields });
    t.tickets.groupSize.mockResolvedValue(3);
    const again = await t.service.fileOffline(t.recording);
    expect(again.ticket).toMatchObject({ reference: first.ticket.reference, others: 2 });
    expect(t.tickets.create).toHaveBeenCalledOnce();
  });

  it("leaves the phone's location out when the caller named a city far from the phone", async () => {
    const t = setup();
    t.geocoder.search.mockResolvedValue({ lat: 26.45, lng: 74.64 });
    await t.service.fileOffline(t.recording);
    expect(t.geocoder.search).toHaveBeenCalledWith('Jaipur');
    const [fields] = t.tickets.create.mock.calls[0];
    expect(fields.geo).toBeUndefined();
    expect(fields.offline?.phoneWasIn).toBe('Jaipur');
  });

  it('files nothing when the recording is silent', async () => {
    const t = setup();
    t.sarvam.hear.mockResolvedValue({
      transcript: '  ',
      languageCode: null,
    });
    await expect(t.service.fileOffline(t.recording)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
    expect(t.tickets.create).not.toHaveBeenCalled();
  });

  it('files nothing when the AI cannot be reached, so the phone can send it again', async () => {
    const t = setup();
    t.llm.understandRecording.mockRejectedValue(new Error('timeout'));
    await expect(t.service.fileOffline(t.recording)).rejects.toThrow('timeout');
    expect(t.tickets.create).not.toHaveBeenCalled();
    t.llm.understandRecording.mockResolvedValue({
      fields: none,
      stage: 'collecting',
      reply: 'ok',
      reply_language: 'hi-IN',
    });
    expect((await t.service.fileOffline(t.recording)).ticket.reference).toBe(
      'SUN-100001',
    );
  });

  it('saves the photo before filing and checks it afterwards', async () => {
    const t = setup();
    const photo = { mime: 'image/jpeg', data: Buffer.from('jpg') };
    await t.service.fileOffline({ ...t.recording, photo });
    expect(t.tickets.savePhoto).toHaveBeenCalledWith(
      t.recording.id,
      null,
      'image/jpeg',
      photo.data,
    );
    expect(t.tickets.savePhoto.mock.invocationCallOrder[0]).toBeLessThan(
      t.tickets.create.mock.invocationCallOrder[0],
    );
    expect(t.llm.checkPhoto).toHaveBeenCalled();
  });
});
