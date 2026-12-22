import { useEffect, useState } from 'react';
import { dishImagePath } from '@twiggy/shared';
import { api } from '../lib/api';
import { STATUS_SHORT, useTracker } from '../lib/tracker';
import type { Order } from '../lib/types';
import { Icon } from './Icon';

/** Compact order message in the chat; the full tracking opens in its own panel. */
export function OrderChip({ initial }: { initial: Order }) {
  const { open } = useTracker();
  const [order, setOrder] = useState(initial);
  const final = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  useEffect(() => {
    if (final) return;
    const t = setInterval(() => { api<Order>(`/orders/${order.order_id}`).then(setOrder).catch(() => undefined); }, 5000);
    return () => clearInterval(t);
  }, [order.order_id, final]);

  const first = order.items[0];
  return (
    <div className={`order-chip enter s-${order.status.toLowerCase()}`}>
      {first && <img src={dishImagePath(first.name)} alt="" />}
      <div className="oc-main">
        <span className="oc-status">{!final && <i />}{STATUS_SHORT[order.status]}{!final && ` · about ${order.minutes_remaining} min`}</span>
        <b>{order.restaurant.name}</b>
        <span className="muted small">Order {order.order_id} · ₹{order.total}</span>
      </div>
      <button className="btn primary sm" type="button" onClick={() => open(order)}><Icon name="pin" />{final ? 'View' : <>Track<span className="oc-live-word"> live</span></>}</button>
    </div>
  );
}
