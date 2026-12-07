import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { randomInt } from 'node:crypto';
import { literal } from 'sequelize';
import { Ticket, type TicketStatus } from './ticket.model.js';
import { NotifyService, type NotifyResult } from '../notify/notify.service.js';
import { DOMAIN, type DomainFields } from '../assistant/domain.js';

const STATUS_TEXT: Record<TicketStatus, { hi: string; en: string }> = {
  open: { hi: 'दर्ज हो गई है', en: 'has been registered' },
  in_progress: { hi: 'पर काम शुरू हो गया है', en: 'is being worked on' },
  resolved: { hi: 'हल हो गई है', en: 'has been resolved' },
  rejected: { hi: 'बंद कर दी गई है', en: 'has been closed' },
};

@Injectable()
export class TicketsService {
  private readonly logger = new Logger(TicketsService.name);

  constructor(
    @InjectModel(Ticket) private readonly tickets: typeof Ticket,
    private readonly notify: NotifyService,
  ) {}

  async create(fields: DomainFields, language: string | null, conversationId: string) {
    const prefix = DOMAIN.smsBrand.slice(0, 3).toUpperCase();
    return this.tickets.create({
      reference: `${prefix}-${randomInt(1000, 9999)}${randomInt(10, 99)}`,
      fields,
      phone: fields.phone,
      language,
      conversationId,
    });
  }

  /** Urgent complaints still waiting for action come first, then newest first. */
  list() {
    const urgentFirst = literal(
      `CASE WHEN "fields"->>'urgency' = 'high' AND "status" IN ('open', 'in_progress') THEN 0 ELSE 1 END`,
    );
    return this.tickets.findAll({ order: [urgentFirst, ['createdAt', 'DESC']], limit: 200 });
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
    ticket.status = status;
    await ticket.save();

    let notification: NotifyResult | null = null;
    if (notify && ticket.phone) {
      notification = await this.notify.send(ticket.phone, this.statusMessage(ticket));
      this.logger.log(`Notify ${ticket.reference}: ${notification.channel} ok=${notification.ok}`);
    }
    return { ticket, notification };
  }

  private statusMessage(ticket: Ticket): string {
    const text = STATUS_TEXT[ticket.status];
    return ticket.language?.startsWith('en')
      ? `${DOMAIN.smsBrand}: Your complaint ${ticket.reference} ${text.en}.`
      : `${DOMAIN.smsBrand}: आपकी शिकायत ${ticket.reference} ${text.hi}।`;
  }
}
