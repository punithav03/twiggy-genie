import { useState } from 'react';
import { errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import { Icon } from './Icon';

export function CartPanel({ onReview, open, onClose }: { onReview: () => Promise<void> | void; open: boolean; onClose: () => void }) {
  const { cart, setQuantity, clear } = useCart();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const filled = Boolean(cart && cart.items.length > 0);
  const pct = cart ? Math.min(100, Math.round((cart.total / Math.max(1, cart.budget)) * 100)) : 0;

  const run = async (fn: () => Promise<void> | void) => {
    setError('');
    setBusy(true);
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <aside className={`cart${filled ? ' filled' : ''}${open ? ' open' : ''}`} aria-label="Cart">
      <div className="cart-head"><Icon name="cart" />Your cart<button className="iconbtn sheet-close" type="button" aria-label="Close cart" onClick={onClose}>×</button></div>
      {!filled && (
        <div className="when-empty"><Icon name="cart" /><p>Your cart is empty.<br />Tell Genie what you feel like.</p></div>
      )}
      {filled && cart && (
        <div className="when-filled">
          <p className="muted small">{cart.restaurant?.name} · about {cart.eta_minutes} min</p>
          <ul className="items">
            {cart.items.map((it) => (
              <li className="item" key={it.dish_id}>
                <span className={`vdot ${it.veg_type}`} aria-label={it.veg_type === 'veg' ? 'Vegetarian' : it.veg_type === 'egg' ? 'Contains egg' : 'Non-vegetarian'} />
                <div className="item-main"><b>{it.name}</b><span className="muted small">Spice {it.spice_level}{it.allergens.length ? ` · ${it.allergens.join(', ').replace('_', ' ')}` : ''}</span></div>
                <div className="qty">
                  <button className="q" type="button" aria-label={`One less ${it.name}`} disabled={busy} onClick={() => run(() => setQuantity(it.dish_id, it.quantity - 1))}><Icon name="minus" /></button>
                  <span aria-live="polite">{it.quantity}</span>
                  <button className="q" type="button" aria-label={`One more ${it.name}`} disabled={busy || it.quantity >= 20} onClick={() => run(() => setQuantity(it.dish_id, it.quantity + 1))}><Icon name="plus" /></button>
                </div>
                <span className="price">₹{it.line_total}</span>
              </li>
            ))}
          </ul>
          <div className="totalrow"><span>Total</span><b>₹{cart.total}</b></div>
          <div>
            <div className="bar" aria-hidden="true"><span style={{ width: `${pct}%`, background: cart.budget_left < 0 ? 'var(--warn)' : undefined }} /></div>
            <span className="muted small">{cart.budget_left >= 0 ? `₹${cart.budget_left} left of ₹${cart.budget} budget` : `₹${-cart.budget_left} over your ₹${cart.budget} budget`}</span>
          </div>
          <button className="btn primary wide" type="button" disabled={busy} onClick={() => run(onReview)}>Review order</button>
          <button className="btn ghost sm" type="button" disabled={busy} onClick={() => run(clear)}><Icon name="trash" />Clear cart</button>
          <div className="safe"><Icon name="shield" /><span>Every item here fits your diet and allergies. Genie checks again before ordering.</span></div>
        </div>
      )}
      {error && <p className="form-error" role="alert">{error}</p>}
    </aside>
  );
}
