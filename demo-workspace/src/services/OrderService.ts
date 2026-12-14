import { OrderEntity } from '../models/OrderEntity';

function Injectable(): ClassDecorator {
  return () => undefined;
}

@Injectable()
export class OrderService {
  private readonly store: OrderEntity[] = [];

  public async listActiveOrders(): Promise<OrderEntity[]> {
    return this.store;
  }

  public async createOrder(payload: Partial<OrderEntity>): Promise<OrderEntity> {
    const entity = new OrderEntity(
      payload.customer ?? 'Guest',
      payload.totalUsd ?? 0
    );
    this.store.push(entity);
    return entity;
  }
}
