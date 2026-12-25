import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import { DishImage, VegMark } from './DishCard';
import { GroupBox } from './GroupBox';
import { Icon } from './Icon';

/**
 * The cart as a side panel, shared by every page. Closed at first; opens when something is
 * added (desktop) or from the cart button; closes with ×, Esc, or a tap outside on phones.
 */
export function CartPanel() {
  const { cart, setQuantity, clear, panelOpen, setPanelOpen, pulse } = useCart();
  const [toast, setToast] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const panel = useRef<HTMLElement>(null);
  const filled = Boolean(cart && cart.items.length > 0);
  const pct = cart ? Math.min(100, Math.round((cart.total / Math.max(1, cart.budget)) * 100)) : 0;

  // Phones: the sheet stays closed on Add (it would cover the chat); a short note confirms instead.
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!pulse || window.matchMedia('(min-width: 761px)').matches) return;
    setToast(true);
  }, [pulse]);
  useEffect(() => {
    if (!toast || held) return; // stays while a finger or pointer is on it
    const t = setTimeout(() => setToast(false), 4000);
    return () => clearTimeout(t);
  }, [toast, held, pulse]);

  useEffect(() => {
    if (!panelOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanelOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelOpen, setPanelOpen]);

  const run = async (fn: () => Promise<void> | void) => {
    setError('');
    setBusy(true);
    try { await fn(); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  // The preview card lives in the Genie chat, so "Review order" goes there.
  const review = () => {
    setPanelOpen(false);
    navigate('/?review=1', { replace: pathname === '/' });
  };

  const last = cart?.items[cart.items.length - 1];
  return (
    <>
      {toast && !panelOpen && cart && cart.item_count > 0 && (
        <div className="cart-toast" role="status" onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
          <Icon name="check" />
          <span><b>Added to cart</b>{cart.item_count} item{cart.item_count > 1 ? 's' : ''} · ₹{cart.total}{last ? ` · ${cart.restaurant?.name}` : ''}</span>
          <button type="button" onClick={() => { setToast(false); setPanelOpen(true); }}>View</button>
        </div>
      )}
      <button className={`cd-scrim${panelOpen ? ' on' : ''}`} type="button" aria-hidden={!panelOpen} tabIndex={-1} onClick={() => setPanelOpen(false)} />
      <aside ref={panel} className={`cdrawer${panelOpen ? ' open' : ''}${filled ? ' filled' : ''}`} aria-label="Cart" aria-hidden={!panelOpen} inert={!panelOpen}>
        <div className="cd-head">
          <span><Icon name="cart" />Your cart{cart && cart.item_count > 0 && <em>{cart.item_count}</em>}</span>
          <button className="iconbtn" type="button" aria-label="Close cart" onClick={() => setPanelOpen(false)}><Icon name="close" /></button>
        </div>
        {!filled && (
          <div className="cd-empty">
            <span className="cd-empty-ic"><Icon name="cart" /></span>
            <b>Your cart is empty</b>
            <p>Ask Genie for something, or add dishes from a restaurant menu.</p>
            <button className="btn ghost sm" type="button" onClick={() => { setPanelOpen(false); navigate('/restaurants'); }}><Icon name="store" />Browse restaurants</button>
          </div>
        )}
        {filled && cart && (
          <div className="cd-body">
            <p className="cd-rest"><Icon name="store" />{cart.restaurant?.name}<span>about {cart.eta_minutes} min</span></p>
            <ul className="cd-items">
              {cart.items.map((it) => (
                <li key={it.dish_id}>
                  <DishImage name={it.name} src={it.image_url} className="thumb" />
                  <div className="cd-item-main"><b><VegMark type={it.veg_type} />{it.name}</b><span>₹{it.price} each</span></div>
                  <div className="qty">
                    <button className="q" type="button" aria-label={`One less ${it.name}`} disabled={busy} onClick={() => run(() => setQuantity(it.dish_id, it.quantity - 1))}><Icon name="minus" /></button>
                    <span aria-live="polite">{it.quantity}</span>
                    <button className="q" type="button" aria-label={`One more ${it.name}`} disabled={busy || it.quantity >= 20} onClick={() => run(() => setQuantity(it.dish_id, it.quantity + 1))}><Icon name="plus" /></button>
                  </div>
                  <span className="price">₹{it.line_total}</span>
                </li>
              ))}
            </ul>
            <div className="cd-foot">
              <div className="totalrow"><span>Total</span><b>₹{cart.total}</b></div>
              <div className="bar" aria-hidden="true"><span style={{ width: `${pct}%`, background: cart.budget_left < 0 ? 'var(--warn)' : undefined }} /></div>
              <span className="muted small">{cart.budget_left >= 0 ? `₹${cart.budget_left} left of your ₹${cart.budget} budget` : `₹${-cart.budget_left} over your usual ₹${cart.budget} budget`}</span>
              <button className="btn primary wide" type="button" disabled={busy} onClick={review}>Review order</button>
              <button className="btn ghost sm" type="button" disabled={busy} onClick={() => run(clear)}><Icon name="trash" />Clear cart</button>
              <GroupBox />
              <div className="safe"><Icon name="shield" /><span>Every item fits your diet and allergies. Genie checks again before ordering.</span></div>
            </div>
          </div>
        )}
        {error && <p className="form-error" role="alert">{error}</p>}
      </aside>
    </>
  );
}
