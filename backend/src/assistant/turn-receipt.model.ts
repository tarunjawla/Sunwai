import { Column, DataType, Model, PrimaryKey, Table } from 'sequelize-typescript';

/**
 * The answer given to each turn, saved together with the complaint it filed.
 * When a phone loses the reply and sends the same turn again, it gets this
 * answer back instead of the turn being handled (and filed) twice.
 */
@Table({ tableName: 'turn_receipts', updatedAt: false })
export class TurnReceipt extends Model {
  /** Made up by the browser, one for each thing the user says. */
  @PrimaryKey
  @Column(DataType.UUID)
  declare turnId: string;

  /** The full answer except the audio, which is spoken again when needed. */
  @Column(DataType.JSONB)
  declare answer: object;
}
