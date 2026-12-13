import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { randomInt, randomUUID } from 'node:crypto';
import { literal, Op, UniqueConstraintError, type Transaction } from 'sequelize';
import { Ticket, type TicketStatus } from './ticket.model.js';
import { TicketEvent } from './ticket-event.model.js';
import { Photo } from './photo.model.js';
import { ProofPhoto } from './proof-photo.model.js';
import { sameSpot } from './same-spot.js';
import { NotifyService, type NotifyResult } from '../notify/notify.service.js';
import { chooseDepartment, departmentOf, type DepartmentKey, type FiledFields, type Geo, type PhotoCheck } from '../assistant/departments.js';
import { DOMAIN, type DomainFields } from '../assistant/domain.js';

const STATUS_TEXT: Record<TicketStatus, { hi: string; en: string }> = {
  open: { hi: 'दर्ज हो गई है', en: 'has been registered' },
  in_progress: { hi: 'पर काम शुरू हो गया है', en: 'is being worked on' },
  resolved: { hi: 'हल हो गई है', en: 'has been resolved' },
  rejected: { hi: 'बंद कर दी गई है', en: 'has been closed' },
};

const REFERENCE_TRIES = 5;

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    @InjectModel(Ticket) private readonly tickets: typeof Ticket,
    @InjectModel(TicketEvent) private readonly events: typeof TicketEvent,
    @InjectModel(Photo) private readonly photos: typeof Photo,
    @InjectModel(ProofPhoto) private readonly proofs: typeof ProofPhoto,
    private readonly notify: NotifyService,
  ) {}

  /**
   * References are random, so two can clash. The database refuses the second one
   * and this tries another. Each try is its own savepoint: without it, Postgres
   * would cancel the whole transaction on the first clash.
   */
  async create(
    fields: DomainFields,
    language: string | null,
    conversationId: string,
    transaction?: Transaction,
  ): Promise<Ticket> {
    const filed: FiledFields = { ...fields, department: chooseDepartment(fields) };
    const first = await this.firstAtSameSpot(filed, transaction);
    if (first) filed.groupOf = first;
    const id = randomUUID();
    const photo = await this.photos.findOne({ where: { conversationId }, attributes: ['id'], transaction });
    const photoUrl = photo ? photoPath(id) : null;
    const prefix = DOMAIN.smsBrand.slice(0, 3).toUpperCase();
    for (let tries = 1; ; tries++) {
      const reference = `${prefix}-${randomInt(100_000, 1_000_000)}`;
      try {
        return await this.tickets.sequelize!.transaction({ transaction }, (savepoint) =>
          this.tickets.create(
            { id, reference, fields: filed, phone: fields.phone, language, conversationId, photoUrl },
            { transaction: savepoint },
          ),
        );
      } catch (err) {
        if (!(err instanceof UniqueConstraintError) || tries === REFERENCE_TRIES) throw err;
        this.logger.warn(`Reference ${reference} is taken, trying another`);
      }
    }
  }

  /** Urgent complaints still waiting for action come first, then newest first. Includes each one's department and history. */
  async list() {
    const urgentFirst = literal(
      `CASE WHEN "fields"->>'urgency' = 'high' AND "status" IN ('open', 'in_progress') THEN 0 ELSE 1 END`,
    );
    const tickets = await this.tickets.findAll({ order: [urgentFirst, ['createdAt', 'DESC']], limit: 200 });
    const events = await this.events.findAll({
      where: { ticketId: tickets.map((t) => t.id) },
      order: [['createdAt', 'ASC']],
    });
    return tickets.map((t) => ({
      ...t.toJSON(),
      department: departmentOf(t.fields),
      events: events.filter((e) => e.ticketId === t.id),
    }));
  }

  /** The first open complaint about the same spot in the last 30 days, if any. */
  private async firstAtSameSpot(fields: FiledFields, transaction?: Transaction): Promise<string | null> {
    if (!fields.category || fields.category === 'other') return null;
    const open = await this.tickets.findAll({
      where: {
        status: ['open', 'in_progress'],
        createdAt: { [Op.gt]: new Date(Date.now() - 30 * 24 * 60 * 60_000) },
        [Op.and]: [literal(`"fields"->>'category' = ${this.tickets.sequelize!.escape(fields.category)}`)],
      },
      order: [['createdAt', 'ASC']],
      limit: 300,
      transaction,
    });
    const match = open.find((t) => sameSpot(fields, t.fields));
    return match ? (match.fields.groupOf ?? match.reference) : null;
  }

  /** How many complaints share this spot: the first one and all that joined it. */
  async groupSize(first: string, transaction?: Transaction) {
    return this.tickets.count({
      transaction,
      where: { [Op.or]: [{ reference: first }, literal(`"fields"->>'groupOf' = ${this.tickets.sequelize!.escape(first)}`)] },
    });
  }

  /** For "what happened to my complaint?": by reference, or every one filed from a phone number, newest first. */
  async findForStatus(query: { reference: string } | { phone: string }) {
    const where = 'reference' in query ? { reference: query.reference } : { phone: query.phone };
    return this.tickets.findAll({ where, order: [['createdAt', 'DESC']], limit: 20 });
  }

  /** One photo per conversation: a new one replaces the last. Also shown on the complaint if it is already filed. */
  async savePhoto(conversationId: string, ticketId: string | null, mime: string, data: Buffer) {
    await this.photos.sequelize!.transaction(async (transaction) => {
      await this.photos.destroy({ where: { conversationId }, transaction });
      await this.photos.create({ conversationId, mime, data }, { transaction });
      if (ticketId) await this.tickets.update({ photoUrl: photoPath(ticketId) }, { where: { id: ticketId }, transaction });
    });
  }

  async photoOf(ticketId: string) {
    const ticket = await this.get(ticketId);
    const photo = ticket.conversationId ? await this.photos.findOne({ where: { conversationId: ticket.conversationId } }) : null;
    if (!photo) throw new NotFoundException('No photo for this complaint');
    return photo;
  }

  /** Details added after filing (location, photo check, PIN or city from the map) are copied to the complaint. */
  async addDetails(ticketId: string, details: Partial<FiledFields>) {
    const ticket = await this.get(ticketId);
    await ticket.update({ fields: { ...ticket.fields, ...details } as FiledFields });
  }

  async setGeo(ticketId: string, geo: Geo) {
    await this.addDetails(ticketId, { geo });
  }

  async setPhotoCheck(ticketId: string, check: PhotoCheck) {
    const ticket = await this.get(ticketId);
    await this.addDetails(ticketId, { photo_check: check, ...(check.danger && { urgency: 'high' as const }) });
    return ticket;
  }

  /** A photo of the fix, from the dashboard. One per complaint: a new one replaces the last. */
  async saveProof(ticketId: string, mime: string, data: Buffer) {
    const ticket = await this.get(ticketId);
    await this.proofs.sequelize!.transaction(async (transaction) => {
      await this.proofs.destroy({ where: { ticketId: ticket.id }, transaction });
      await this.proofs.create({ ticketId: ticket.id, mime, data }, { transaction });
      await ticket.update({ fields: { ...ticket.fields, proofAt: new Date().toISOString() } }, { transaction });
      await this.events.create({ ticketId: ticket.id, kind: 'proof', status: ticket.status, detail: 'Photo of the fix added' }, { transaction });
    });
  }

  async proofOf(idOrReference: string) {
    const ticket = await this.get(idOrReference);
    const proof = await this.proofs.findOne({ where: { ticketId: ticket.id } });
    if (!proof) throw new NotFoundException('No photo of the fix');
    return proof;
  }

  /** The citizen, asked by voice, says a "fixed" complaint isn't fixed: it opens again and the dashboard says why. */
  async reopenByCitizen(reference: string) {
    const ticket = await this.get(reference);
    if (ticket.status !== 'resolved') return ticket;
    await this.tickets.sequelize!.transaction(async (transaction) => {
      await ticket.update(
        { status: 'open', fields: { ...ticket.fields, reopened: (ticket.fields.reopened ?? 0) + 1 } },
        { transaction },
      );
      await this.events.create(
        { ticketId: ticket.id, kind: 'citizen', status: 'open', detail: 'Reopened: the citizen says it is not fixed' },
        { transaction },
      );
    });
    return ticket;
  }

  async confirmedByCitizen(reference: string) {
    const ticket = await this.get(reference);
    await this.events.create({ ticketId: ticket.id, kind: 'citizen', status: ticket.status, detail: 'The citizen confirmed it is fixed' });
    return ticket;
  }

  async get(idOrReference: string) {
    const isUuid = /^[0-9a-f-]{36}$/i.test(idOrReference);
    const ticket = await this.tickets.findOne({
      where: isUuid ? { id: idOrReference } : { reference: idOrReference.toUpperCase() },
    });
    if (!ticket) throw new NotFoundException('Ticket not found');
    return ticket;
  }

  /** Changes status and tells the citizen. Returns how the notification went. */
  async updateStatus(id: string, status: TicketStatus, notify: boolean) {
    const ticket = await this.get(id);
    // A double click must not send (and pay for) the same SMS twice.
    if (ticket.status === status) return { ticket, notification: null };

    // Other reports of the same spot follow, so every caller hears the same status.
    const first = ticket.fields.groupOf ?? ticket.reference;
    const sameSpot = await this.tickets.findAll({
      where: {
        id: { [Op.ne]: ticket.id },
        status: { [Op.ne]: status },
        [Op.or]: [{ reference: first }, literal(`"fields"->>'groupOf' = ${this.tickets.sequelize!.escape(first)}`)],
      },
    });
    await this.tickets.sequelize!.transaction(async (transaction) => {
      await ticket.update({ status }, { transaction });
      await this.events.create({ ticketId: ticket.id, kind: 'status', status }, { transaction });
      for (const other of sameSpot) {
        await other.update({ status }, { transaction });
        await this.events.create({ ticketId: other.id, kind: 'status', status, detail: `Same spot as ${ticket.reference}` }, { transaction });
      }
    });
    const notification = notify ? await this.tellCitizen(ticket) : null;
    if (notify) for (const other of sameSpot) await this.tellCitizen(other);
    return { ticket, notification, alsoUpdated: sameSpot.length };
  }

  /** For when the road turned out to be someone else's, or nobody could tell at filing. */
  async changeDepartment(id: string, key: DepartmentKey) {
    const ticket = await this.get(id);
    const fields = { ...ticket.fields, department: key };
    const department = departmentOf(fields);
    if (departmentOf(ticket.fields).key === key) return { department };

    await this.tickets.sequelize!.transaction(async (transaction) => {
      await ticket.update({ fields }, { transaction });
      await this.events.create(
        { ticketId: ticket.id, kind: 'department', status: ticket.status, detail: department.en },
        { transaction },
      );
    });
    return { department };
  }

  /** Sends the current status again, for when the first message failed. */
  async resendMessage(id: string) {
    const ticket = await this.get(id);
    return { ticket, notification: await this.tellCitizen(ticket) };
  }

  /** Never throws: the status is already saved, so a failed message must not look like a failed change. */
  private async tellCitizen(ticket: Ticket): Promise<NotifyResult | null> {
    if (!ticket.phone) return null;
    const result = await this.notify.send(ticket.phone, this.statusMessage(ticket));
    this.logger.log(`Notify ${ticket.reference}: ${result.channel} ok=${result.ok}`);
    try {
      await this.events.create({ ticketId: ticket.id, kind: 'message', status: ticket.status, ...result });
    } catch (err) {
      this.logger.error(`Could not record the message for ${ticket.reference}: ${(err as Error).message}`);
    }
    return result;
  }

  private statusMessage(ticket: Ticket): string {
    const text = STATUS_TEXT[ticket.status];
    return ticket.language?.startsWith('en')
      ? `${DOMAIN.smsBrand}: Your complaint ${ticket.reference} ${text.en}.`
      : `${DOMAIN.smsBrand}: आपकी शिकायत ${ticket.reference} ${text.hi}।`;
  }
}

/** Where the dashboard fetches a complaint's photo. */
const photoPath = (ticketId: string) => `/tickets/${ticketId}/photo`;
