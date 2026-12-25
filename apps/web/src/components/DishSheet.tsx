import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ALLERGEN_LABELS, type Allergen } from '@twiggy/shared';
import { api, ApiError, errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import type { Cart, Dish } from '../lib/types';
import { DishImage, Spice, VegMark } from './DishCard';
import { Icon } from './Icon';

/**
 * Tapping a dish never fills the cart by itself: this sheet asks how many, shows the total,
 * and only then adds. "Review order" adds and goes straight to the preview.
 */
export function DishSheet({ dish, onClose, onReview }: { dish: Dish; onClose: () => void; onReview: () => void }) {
  const { cart, refresh } = useCart();
  const inCart = cart?.items.find((i) => i.dish_id === dish.id)?.quantity ?? 0;
  const [qty, setQty] = useState(inCart || 1);
  const [busy, setBusy] = useState<'add' | 'review' | null>(null);
  const [error, setError] = useState('');
  const [other, setOther] = useState<string | null>(null); // the cart holds another restaurant
  const minus = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    minus.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close.current(); } };
    window.addEventListener('keydown', onKey, true);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; };
  }, []);

  const wanted = useRef<'add' | 'review'>('add');
  const save = async (then: 'add' | 'review', replace = false) => {
    wanted.current = then; // remembered, so "Start a new cart" finishes what was asked
    setBusy(then);
    setError('');
    try {
      if (inCart && !replace) await api<Cart>(`/cart/items/${dish.id}`, { method: 'PATCH', body: { quantity: qty } });
      else await api<Cart>('/cart/items', { method: 'POST', body: { dish_id: dish.id, quantity: qty, ...(replace ? { replace_cart: true } : {}) } });
      await refresh();
      if (then === 'review') onReview(); else onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'DIFFERENT_RESTAURANT') setOther(cart?.restaurant?.name ?? 'another restaurant');
      else setError(errorMessage(e));
      setBusy(null);
    }
  };

  const total = dish.price * qty;
  return createPortal(
    <div className="dsheet-wrap" role="dialog" aria-modal="true" aria-label={`Order ${dish.name}`} onClick={() => { if (busy === null) onClose(); }}>
      <div className="dsheet" onClick={(e) => e.stopPropagation()}>
        <div className="ds-photo">
          <DishImage name={dish.name} src={dish.image_url} />
          <button className="ds-close" type="button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        </div>
        <div className="ds-body">
          <div className="ds-title"><VegMark type={dish.veg_type} /><h2>{dish.name}</h2></div>
          <p className="ds-from">{dish.restaurant_name}</p>
          <div className="ds-meta">
            <span className="rating"><Icon name="star" />{dish.rating.toFixed(1)}</span>
            <span><Icon name="clock" />about {dish.eta_minutes} min</span>
            <Spice level={dish.spice_level} />
          </div>
          {dish.allergens.length > 0 && <p className="ds-allergens">Contains {dish.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ')}</p>}

          {other ? (
            <div className="ds-other" role="alert">
              <p>Your cart has dishes from <b>{other}</b>. A cart holds one restaurant at a time.</p>
              <div className="ds-actions">
                <button className="btn ghost" type="button" disabled={busy !== null} onClick={() => setOther(null)}>Keep my cart</button>
                <button className="btn primary" type="button" disabled={busy !== null} onClick={() => void save(wanted.current, true)}>Start a new cart</button>
              </div>
            </div>
          ) : (
            <>
              <div className="ds-qty">
                <span id="ds-q">How many?</span>
                <div className="ds-step" role="group" aria-labelledby="ds-q">
                  <button ref={minus} type="button" aria-label="One less" disabled={qty <= 1} onClick={() => setQty((q) => Math.max(1, q - 1))}><Icon name="minus" /></button>
                  <output aria-live="polite">{qty}</output>
                  <button type="button" aria-label="One more" disabled={qty >= 20} onClick={() => setQty((q) => Math.min(20, q + 1))}><Icon name="plus" /></button>
                </div>
                <b className="ds-total">₹{total.toLocaleString('en-IN')}</b>
              </div>
              {error && <p className="form-error" role="alert">{error}</p>}
              <div className="ds-actions">
                <button className="btn ghost" type="button" disabled={busy !== null} onClick={() => void save('add')}>
                  {busy === 'add' ? <span className="spinner" aria-hidden="true" /> : null}{inCart ? 'Update cart' : 'Add to cart'}
                </button>
                <button className="btn primary" type="button" disabled={busy !== null} onClick={() => void save('review')}>
                  {busy === 'review' ? <span className="spinner" aria-hidden="true" /> : null}Review order<Icon name="send" />
                </button>
              </div>
              <p className="ds-note"><Icon name="shield" />Nothing is ordered until you confirm on the next step.</p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
