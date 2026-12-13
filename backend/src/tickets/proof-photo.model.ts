import { Column, DataType, Default, Index, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** A photo an official added when marking a complaint fixed. */
@Table({ tableName: 'proof_photos', updatedAt: false })
export class ProofPhoto extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Index
  @Column(DataType.UUID)
  declare ticketId: string;

  @Column(DataType.STRING)
  declare mime: string;

  @Column(DataType.BLOB)
  declare data: Buffer;
}
