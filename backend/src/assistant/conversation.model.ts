import { Column, DataType, Default, Model, PrimaryKey, Table } from 'sequelize-typescript';
import type { DomainFields } from './domain.js';

export interface Turn {
  role: 'user' | 'assistant';
  text: string;
}

export type Stage = 'collecting' | 'confirming' | 'confirmed' | 'cancelled';

@Table({ tableName: 'conversations' })
export class Conversation extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Default([])
  @Column(DataType.JSONB)
  declare turns: Turn[];

  @Default({})
  @Column(DataType.JSONB)
  declare fields: Partial<DomainFields>;

  @Default('collecting')
  @Column(DataType.STRING)
  declare stage: Stage;

  @Column(DataType.STRING)
  declare language: string | null;

  @Column(DataType.UUID)
  declare ticketId: string | null;
}
