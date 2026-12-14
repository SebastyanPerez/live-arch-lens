import { OrderService } from '../services/OrderService';

// Mock Express-compatible Router signature for demo workspace
const router = {
  get: (_path: string, _handler: (...args: unknown[]) => unknown) => undefined,
  post: (_path: string, _handler: (...args: unknown[]) => unknown) => undefined,
};

const orderService = new OrderService();

router.get('/api/orders', async (_req, _res) => {
  return orderService.listActiveOrders();
});

router.post('/api/orders', async (req: any, _res) => {
  return orderService.createOrder(req.body);
});

export default router;
