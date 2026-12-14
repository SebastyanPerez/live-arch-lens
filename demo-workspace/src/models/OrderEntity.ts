function Entity(_tableName?: string): ClassDecorator {
  return () => undefined;
}

function PrimaryGeneratedColumn(): PropertyDecorator {
  return () => undefined;
}

function Column(): PropertyDecorator {
  return () => undefined;
}

@Entity('orders')
export class OrderEntity {
  @PrimaryGeneratedColumn()
  public id!: string;

  @Column()
  public customer: string;

  @Column()
  public totalUsd: number;

  constructor(customer: string, totalUsd: number) {
    this.customer = customer;
    this.totalUsd = totalUsd;
  }
}
