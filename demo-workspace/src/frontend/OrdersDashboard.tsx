import React, { useEffect, useState } from 'react';
import axios from 'axios';

interface OrderSummary {
  id: string;
  customer: string;
  totalUsd: number;
}

export function OrdersDashboard() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [kpiCount, setKpiCount] = useState<number>(0);

  useEffect(() => {
    async function loadArchitectureDemo() {
      const ordersRes = await fetch('/api/orders');
      const data = await ordersRes.json();
      setOrders(data);

      const metricsRes = await fetch('/api/analytics/metrics');
      const metrics = await metricsRes.json();
      setKpiCount(metrics.activeOrders ?? 0);
    }

    void loadArchitectureDemo();
  }, []);

  async function handleCreateOrder() {
    await axios.post('/api/orders', {
      customer: 'Acme Corp',
      totalUsd: 420,
    });
  }

  return (
    <section>
      <h2>Active Orders ({kpiCount})</h2>
      <button onClick={handleCreateOrder}>Create Order</button>
      <ul>
        {orders.map((order) => (
          <li key={order.id}>
            {order.customer} — ${order.totalUsd}
          </li>
        ))}
      </ul>
    </section>
  );
}
