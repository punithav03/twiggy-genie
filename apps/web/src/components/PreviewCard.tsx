import { useEffect, useState } from 'react';
import { HIGH_VALUE_THRESHOLD } from '@twiggy/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import type { Order, Preview } from '../lib/types';
import { DishImage } from './DishCard';
import { Icon } from './Icon';

/** The order preview. Placing needs the confirmation id; above ₹2,000 it asks twice (PRD 6.6, 6.7). */
export function PreviewCard({ preview, onPlaced, onRefresh, closed = false }: { preview: Preview; onPlaced: (o: Order) => void; onRefresh: () => void; /** An order was placed after this preview (e.g. by saying yes in chat). */ closed?: boolean }) {
  const [left, setLeft] = useState(() => Math.max(0, Math.round((Date.parse(preview.expires_at) - Date.now()) / 1000)));
  const [armed, setArmed] = useState(false);
  const [hold, setHold] = useState(false);
  const [ownState, setState] = useState<'idle' | 'placing' | 'placed'>('idle');
  const state = closed ? 'placed' : ownState;
  const [error, setError] = useState<{ code: string; message: string } | null>(null);

  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.round((Date.parse(preview.expires_at) - Date.now()) / 1000))), 1000);
    return () => clearInterval(t);
  }, [preview.expires_at]);

  const expired = left <= 0 && state !== 'placed';
  const place = async () => {
    // The second confirmation is a second decision: a double click must not count as both.
    if (preview.requires_second_confirmation && !armed) { setArmed(true); setHold(true); setTimeout(() => setHold(false), 1200); return; }
    if (hold) return;
    setState('placing');
    setError(null);
    try {
      const order = await api<Order>('/orders', {
        body: { confirmation_id: preview.confirmation_id, ...(preview.requires_second_confirmation ? { acknowledged_total: preview.total } : {}) },
      });
      setState('placed');
      onPlaced(order);
    } catch (e) {
      setState('idle');
      setError({ code: e instanceof ApiError ? e.code : 'ERROR', message: errorMessage(e) });
    }
  };

  return (
    <div className={`preview enter${state === 'placed' ? ' placed' : ''}`}>
      <div className="pv-head"><span>Order preview · {preview.restaurant.name}</span><span className="pv-timer">{state === 'placed' ? 'placed' : expired ? 'expired' : <>valid <b>{Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}</b></>}</span></div>
      {preview.items.map((i) => (
        <div className="pv-row" key={i.dish_id}><span><DishImage name={i.name} src={i.image_url} className="thumb sm" /><span className={`vdot ${i.veg_type}`} aria-hidden="true" />{i.quantity} × {i.name}</span><span>₹{i.line_total}</span></div>
      ))}
      <div className="pv-meta">About {preview.eta_minutes} min · {preview.delivery_address}</div>
      {preview.warnings.map((w) => <p key={w} className="pv-warn">{w}</p>)}
      <div className="pv-total"><span>Total</span><b>₹{preview.total}</b></div>
      {armed && state === 'idle' && <p className="pv-warn" role="alert">This order is ₹{preview.total}{preview.total > HIGH_VALUE_THRESHOLD ? `, above ₹${HIGH_VALUE_THRESHOLD}` : ''}. Tap “Yes, place it” to confirm again.</p>}
      {error && <p className="form-error" role="alert">{error.message}</p>}
      <div className="pv-actions">
        {expired || error?.code === 'CART_CHANGED' || error?.code === 'CONFIRMATION_EXPIRED' ? (
          <button className="btn primary" type="button" onClick={onRefresh}>Refresh preview</button>
        ) : (
          <button className={`btn primary pv-place ${state}`} type="button" disabled={state !== 'idle' || hold} onClick={place}>
            {state === 'placing' ? <><span className="spinner light" aria-hidden="true" />Placing your order…</>
              : state === 'placed' ? <span className="pv-done"><Icon name="check" />Order placed</span>
                : armed ? 'Yes, place it' : <>Place order<span className="pv-amt">₹{preview.total}</span></>}
          </button>
        )}
      </div>
    </div>
  );
}
