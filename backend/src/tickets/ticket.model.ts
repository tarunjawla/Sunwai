import { Column, DataType, Default, Model, PrimaryKey, Table, Unique } from 'sequelize-typescript';
import type { FiledFields } from '../assistant/departments.js';

export const TICKET_STATUSES = ['open', 'in_progress', 'resolved', 'rejected'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** A request the assistant collected and the user confirmed. */
@Table({ tableName: 'tickets' })
export class Ticket extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  /** Short code people can read out or type, e.g. "SUN-482113". */
  @Unique
  @Column(DataType.STRING)
  declare reference: string;

  @Column(DataType.JSONB)
  declare fields: FiledFields;

  @Column(DataType.STRING)
  declare phone: string | null;

  @Column(DataType.STRING)
  declare language: string | null;

  @Default('open')
  @Column(DataType.STRING)
  declare status: TicketStatus;

  @Column(DataType.UUID)
  declare conversationId: string | null;

  @Column(DataType.TEXT)
  declare photoUrl: string | null;
}
