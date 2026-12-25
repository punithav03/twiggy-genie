import { useEffect, useRef, useState } from 'react';
import { dishImagePath } from '@twiggy/shared';
import { subscribe } from '../lib/live';
import { STATUS_SHORT, useTracker } from '../lib/tracker';
import type { Order } from '../lib/types';
import { Icon } from './Icon';

/** Compact order message in the chat; the full tracking opens in its own panel. */
export function OrderChip({ initial, onStatus }: { initial: Order; /** Called when the status changes after the chip appeared. */ onStatus?: (o: Order) => void }) {
  const { open } = useTracker();
  const [order, setOrder] = useState(initial);
  const final = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  // Live status pushed by the server (SSE); each change is also posted into the chat.
  useEffect(() => {
    if (final) return;
    return subscribe(`/api/orders/${order.order_id}/stream`, `/orders/${order.order_id}`, setOrder);
  }, [order.order_id, final]);
  const lastStatus = useRef(initial.status);
  useEffect(() => {
    if (order.status === lastStatus.current) return;
    lastStatus.current = order.status;
    onStatus?.(order);
  }, [order, onStatus]);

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
