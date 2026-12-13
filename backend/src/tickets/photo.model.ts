import { Column, DataType, Default, Index, Model, PrimaryKey, Table } from 'sequelize-typescript';

/** A photo the caller took of the problem. Kept in Postgres: they are small and few. */
@Table({ tableName: 'photos', updatedAt: false })
export class Photo extends Model {
  @PrimaryKey
  @Default(DataType.UUIDV4)
  @Column(DataType.UUID)
  declare id: string;

  @Index
  @Column(DataType.UUID)
  declare conversationId: string;

  @Column(DataType.STRING)
  declare mime: string;

  @Column(DataType.BLOB)
  declare data: Buffer;
}
