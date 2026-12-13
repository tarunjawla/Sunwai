import { Column, DataType, Default, Index, Model, PrimaryKey, Table } from 'sequelize-typescript';
import type { TicketStatus } from './ticket.model.js';

/** Everything that happened to a complaint after it was filed, oldest first. */
@Table({ tableName: 'ticket_events', updatedAt: false })
export class TicketEvent extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Index
  @Column(DataType.UUID)
  declare ticketId: string;

  /** status, department: an official changed it. message: we tried to tell the citizen. */
  @Column(DataType.STRING)
  declare kind: 'status' | 'message' | 'department' | 'proof' | 'citizen';

  /** The status set, or the one it had when the message or department change happened. */
  @Column(DataType.STRING)
  declare status: TicketStatus;

  @Column(DataType.STRING)
  declare channel: string | null;

  /** For messages: did the provider accept it? */
  @Column(DataType.BOOLEAN)
  declare ok: boolean | null;

  /** Why a message failed, or the name of the new department. */
  @Column(DataType.TEXT)
  declare detail: string | null;
}
