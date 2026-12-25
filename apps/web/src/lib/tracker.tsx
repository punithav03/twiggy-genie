import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { TrackerPanel } from '../components/TrackerPanel';
import { subscribe } from './live';
import type { Order } from './types';

interface TrackerState {
  /** The latest order that is still on its way (for the live pill), if any. */
  live: Order | null;
  /** Opens the tracking panel for an order. */
  open: (order: Order) => void;
  close: () => void;
  /** Tell the tracker about a newly placed order. */
  notify: (order: Order) => void;
}

const TrackerContext = createContext<TrackerState | null>(null);
const isLive = (o: Order) => o.status !== 'DELIVERED' && o.status !== 'CANCELLED';

export function TrackerProvider({ children }: { children: ReactNode }) {
  const [live, setLive] = useState<Order | null>(null);
  const [shown, setShown] = useState<Order | null>(null);

  // The latest order, pushed by the server (SSE); re-subscribed after a new order is placed.
  const [generation, setGeneration] = useState(0);
  useEffect(() => subscribe('/api/orders/latest/stream', '/orders/latest', (o) => setLive(isLive(o) ? o : null), () => setLive(null)), [generation]);

  const open = useCallback((o: Order) => setShown(o), []);
  const close = useCallback(() => setShown(null), []);
  const notify = useCallback((o: Order) => { setLive(isLive(o) ? o : null); setShown(o); setGeneration((g) => g + 1); }, []);
  const onChange = useCallback((o: Order) => setLive((cur) => (cur && cur.order_id === o.order_id ? (isLive(o) ? o : null) : cur)), []);

  const value = useMemo(() => ({ live, open, close, notify }), [live, open, close, notify]);
  return (
    <TrackerContext.Provider value={value}>
      {children}
      <TrackerPanel order={shown} onClose={close} onChange={onChange} />
    </TrackerContext.Provider>
  );
}

export function useTracker(): TrackerState {
  const ctx = useContext(TrackerContext);
  if (!ctx) throw new Error('useTracker must be used inside TrackerProvider');
  return ctx;
}

export const STATUS_SHORT: Record<Order['status'], string> = {
  PLACED: 'Placed',
  ACCEPTED: 'Accepted',
  PREPARING: 'Preparing',
  OUT_FOR_DELIVERY: 'On the way',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};
