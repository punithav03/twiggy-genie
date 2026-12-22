import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import type { Order } from '../lib/types';
import { Icon } from './Icon';
import { Journey } from './Journey';

/** Order tracking in its own window (a slide-over panel), so the chat stays a chat. */
export function TrackerPanel({ order, onClose, onChange }: { order: Order | null; onClose: () => void; onChange: (o: Order) => void }) {
  const panel = useRef<HTMLDivElement>(null);
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!order) return;
    opener.current = document.activeElement;
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      (opener.current as HTMLElement | null)?.focus?.();
    };
  }, [order?.order_id, onClose]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!order) return null;
  return (
    <div className="tracker" role="presentation">
      <button className="tracker-scrim" type="button" aria-label="Close tracking" tabIndex={-1} onClick={onClose} />
      <div className="tracker-panel" role="dialog" aria-modal="true" aria-label={`Tracking order ${order.order_id}`} tabIndex={-1} ref={panel}>
        <div className="tracker-head">
          <span><Icon name="bag" />Track your order</span>
          <button className="iconbtn" type="button" aria-label="Close tracking" onClick={onClose}><Icon name="close" /></button>
        </div>
        <Journey initial={order} onChange={onChange} />
        <p className="tracker-tip"><Icon name="spark" />You can also ask Genie “where is my order?” at any time.</p>
        <Link className="tracker-link" to={`/orders/${order.order_id}`} onClick={onClose}>Open full page</Link>
      </div>
    </div>
  );
}
