import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { randomInt, randomUUID } from 'node:crypto';
import { literal, UniqueConstraintError, type Transaction } from 'sequelize';
import { Ticket, type TicketStatus } from './ticket.model.js';
import { TicketEvent } from './ticket-event.model.js';
import { Photo } from './photo.model.js';
import { NotifyService, type NotifyResult } from '../notify/notify.service.js';
import { chooseDepartment, departmentOf, type DepartmentKey, type FiledFields, type Geo } from '../assistant/departments.js';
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
    const filed = { ...fields, department: chooseDepartment(fields) };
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

  /** A location shared after filing is added to the complaint too. */
  async setGeo(ticketId: string, geo: Geo) {
    const ticket = await this.get(ticketId);
    await ticket.update({ fields: { ...ticket.fields, geo } as FiledFields });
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

    await this.tickets.sequelize!.transaction(async (transaction) => {
      await ticket.update({ status }, { transaction });
      await this.events.create({ ticketId: ticket.id, kind: 'status', status }, { transaction });
    });
    return { ticket, notification: notify ? await this.tellCitizen(ticket) : null };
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
