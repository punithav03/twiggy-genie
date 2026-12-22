import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ALLERGEN_LABELS, dishImagePath, type Allergen } from '@twiggy/shared';
import { ApiError, errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import type { Dish } from '../lib/types';
import { Icon } from './Icon';

/** Dish photo with a soft placeholder while loading or if the photo is missing. */
export function DishImage({ name, src, className = '' }: { name: string; src?: string; className?: string }) {
  const [state, setState] = useState<'loading' | 'ok' | 'missing'>('loading');
  return (
    <span className={`dish-img ${state} ${className}`}>
      {state !== 'missing' && (
        <img src={src ? new URL(src, location.origin).pathname : dishImagePath(name)} alt={name} loading="lazy" onLoad={() => setState('ok')} onError={() => setState('missing')} />
      )}
      {state === 'missing' && <span className="dish-img-fallback" aria-hidden="true">{name.slice(0, 1)}</span>}
    </span>
  );
}

const VEG_LABEL = { veg: 'Vegetarian', egg: 'Contains egg', nonveg: 'Non-vegetarian' } as const;

export function VegMark({ type }: { type: Dish['veg_type'] }) {
  return <span className={`vdot ${type}`} role="img" aria-label={VEG_LABEL[type]} title={VEG_LABEL[type]} />;
}

export function Spice({ level }: { level: number }) {
  if (level <= 0) return <span className="spice mild">Mild</span>;
  return <span className="spice" aria-label={`Spice ${level} of 5`} title={`Spice ${level} of 5`}>{Array.from({ length: Math.min(5, level) }, (_, i) => <Icon key={i} name="flame" />)}</span>;
}

/** Add button that turns into a − n + stepper once the dish is in the cart. */
export function AddControl({ dish, compact = false }: { dish: Pick<Dish, 'id' | 'name'>; compact?: boolean }) {
  const { cart, add, setQuantity } = useCart();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [replace, setReplace] = useState<string | null>(null);
  const inCart = cart?.items.find((i) => i.dish_id === dish.id);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); setReplace(null); } catch (e) {
      if (e instanceof ApiError && e.code === 'DIFFERENT_RESTAURANT') setReplace(e.message);
      else setError(errorMessage(e));
    } finally { setBusy(false); }
  };

  return (
    <div className={`add-ctl${compact ? ' compact' : ''}`}>
      {inCart ? (
        <div className="qty on" aria-label={`${inCart.quantity} in cart`}>
          <button className="q" type="button" aria-label={`One less ${dish.name}`} disabled={busy} onClick={() => run(() => setQuantity(dish.id, inCart.quantity - 1))}><Icon name="minus" /></button>
          <span aria-live="polite">{inCart.quantity}</span>
          <button className="q" type="button" aria-label={`One more ${dish.name}`} disabled={busy || inCart.quantity >= 20} onClick={() => run(() => setQuantity(dish.id, inCart.quantity + 1))}><Icon name="plus" /></button>
        </div>
      ) : (
        <button className="btn add" type="button" disabled={busy} onClick={() => run(() => add(dish.id))} aria-label={`Add ${dish.name}`}>
          {busy ? <span className="spinner" aria-hidden="true" /> : <Icon name="plus" />}Add
        </button>
      )}
      {replace && <ReplaceDialog dishName={dish.name} from={cart?.restaurant?.name} busy={busy} onReplace={() => run(() => add(dish.id, true))} onKeep={() => setReplace(null)} />}
      {error && <p className="form-error small" role="alert">{error}</p>}
    </div>
  );
}

/** A cart holds one restaurant: asks before replacing it. Rendered over the page, never clipped by a card. */
function ReplaceDialog({ dishName, from, busy, onReplace, onKeep }: { dishName: string; from?: string; busy: boolean; onReplace: () => void; onKeep: () => void }) {
  const keep = useRef(onKeep);
  keep.current = onKeep;
  useEffect(() => {
    // Esc closes this dialog only, not the cart panel behind it: listen first (capture) and stop there.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      keep.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return createPortal(
    <div className="rd-wrap">
      <button className="rd-scrim" type="button" aria-label="Keep current cart" tabIndex={-1} onClick={onKeep} />
      <div className="rd" role="alertdialog" aria-modal="true" aria-labelledby="rd-title" aria-describedby="rd-text">
        <span className="rd-ic"><Icon name="cart" /></span>
        <h3 id="rd-title">Start a new cart?</h3>
        <p id="rd-text">Your cart has dishes from <b>{from ?? 'another restaurant'}</b>. A cart holds one restaurant, so adding <b>{dishName}</b> will replace them.</p>
        <div className="rd-actions">
          <button className="btn ghost" type="button" onClick={onKeep} autoFocus>Keep current cart</button>
          <button className="btn primary" type="button" disabled={busy} onClick={onReplace}>Start new cart</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Photo card used in chat suggestions and restaurant menus. */
export function DishCard({ dish, showRestaurant = true }: { dish: Dish; showRestaurant?: boolean }) {
  return (
    <article className="dish-card">
      <div className="dc-photo">
        <DishImage name={dish.name} src={dish.image_url} />
        <span className="dc-rating"><Icon name="star" />{dish.rating.toFixed(1)}</span>
      </div>
      <div className="dc-body">
        <div className="dc-title"><VegMark type={dish.veg_type} /><h3>{dish.name}</h3></div>
        {showRestaurant && dish.restaurant_name && <p className="dc-rest">{dish.restaurant_name}</p>}
        <div className="dc-meta"><Spice level={dish.spice_level} /><span><Icon name="clock" />{dish.eta_minutes} min</span></div>
        {dish.allergens.length > 0 && <p className="dc-allergens">Contains {dish.allergens.map((a) => ALLERGEN_LABELS[a as Allergen]?.toLowerCase() ?? a).join(', ')}</p>}
        <div className="dc-foot"><b className="dc-price">₹{dish.price}</b><AddControl dish={dish} /></div>
      </div>
    </article>
  );
}
