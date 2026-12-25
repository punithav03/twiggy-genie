import { useEffect, useState } from 'react';
import { api } from './api';
import type { Order } from './types';

const isFinal = (o: Pick<Order, 'status'>) => o.status === 'DELIVERED' || o.status === 'CANCELLED';
const FALLBACK_POLL_MS = 5000;

/**
 * Subscribes to a server-sent order stream. The server pushes the order at once, again the moment it
 * changes, and every 15 s for the countdown (G3). If streaming isn't possible, it polls instead.
 */
export function subscribe(streamPath: string, pollPath: string, onOrder: (o: Order) => void, onMissing?: () => void): () => void {
  let stopped = false;
  let source: EventSource | undefined;
  let poll: ReturnType<typeof setInterval> | undefined;
  let failures = 0;

  const startPolling = () => {
    if (poll || stopped) return;
    const tick = () => api<Order>(pollPath).then(onOrder).catch((e: { status?: number }) => { if (e?.status === 404) onMissing?.(); });
    void tick();
    poll = setInterval(tick, FALLBACK_POLL_MS);
  };

  if (typeof EventSource === 'undefined') startPolling();
  else {
    source = new EventSource(streamPath);
    source.addEventListener('order', (e) => {
      failures = 0;
      onOrder(JSON.parse((e as MessageEvent).data) as Order);
    });
    source.onerror = () => {
      // The browser retries on its own; after repeated failures (or a 404: no order yet), poll instead.
      if (++failures >= 3 || source?.readyState === EventSource.CLOSED) {
        source?.close();
        source = undefined;
        startPolling();
      }
    };
  }

  return () => {
    stopped = true;
    source?.close();
    if (poll) clearInterval(poll);
  };
}

let speedOnce: Promise<number> | undefined;
/** How much faster than real life the demo's order simulator runs (1 = real time). */
export function useDemoSpeed(): number {
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    speedOnce ??= api<{ simulator_speed?: number }>('/meta').then((m) => m.simulator_speed ?? 1).catch(() => 1);
    let on = true;
    void speedOnce.then((s) => { if (on) setSpeed(s); });
    return () => { on = false; };
  }, []);
  return speed;
}

/** One order, kept live until it is delivered or cancelled. */
export function useLiveOrder(initial: Order): Order {
  const [order, setOrder] = useState(initial);
  useEffect(() => { setOrder(initial); }, [initial.order_id]); // eslint-disable-line react-hooks/exhaustive-deps
  const final = isFinal(order);
  useEffect(() => {
    if (final) return;
    return subscribe(`/api/orders/${order.order_id}/stream`, `/orders/${order.order_id}`, setOrder);
  }, [order.order_id, final]);
  return order;
}

/** The user's most recent order, live (for the status pill). `key` re-subscribes after a new order. */
export function useLatestOrder(key: unknown): Order | null {
  const [order, setOrder] = useState<Order | null>(null);
  useEffect(() => subscribe('/api/orders/latest/stream', '/orders/latest', setOrder, () => setOrder(null)), [key]);
  return order;
}
