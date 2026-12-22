import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { DishCard, DishImage } from '../components/DishCard';
import { Icon } from '../components/Icon';
import { api, errorMessage } from '../lib/api';
import { useCart } from '../lib/cart';
import type { MenuResult } from '../lib/types';

type Sort = 'best' | 'price' | 'fast';

export function Menu() {
  const { id = '' } = useParams();
  const { cart, panelOpen, setPanelOpen } = useCart();
  const [data, setData] = useState<MenuResult | null>(null);
  const [error, setError] = useState('');
  const [sort, setSort] = useState<Sort>('best');

  useEffect(() => { api<MenuResult>(`/restaurants/${id}/menu`).then(setData).catch((e) => setError(errorMessage(e))); }, [id]);

  const dishes = useMemo(() => {
    const list = [...(data?.dishes ?? [])];
    if (sort === 'price') list.sort((a, b) => a.price - b.price);
    if (sort === 'fast') list.sort((a, b) => a.eta_minutes - b.eta_minutes);
    return list;
  }, [data, sort]);

  const r = data?.restaurant;
  const cartHere = cart && cart.items.length > 0;
  return (
    <main className="page wide menu-page">
      <Link to="/restaurants" className="back-link"><Icon name="back" />All restaurants</Link>
      {error && <p className="form-error" role="alert">{error}</p>}
      {r && (
        <header className="menu-hero">
          <DishImage name={dishes[0]?.name ?? r.name} src={r.cover_url} className="mh-photo" />
          <div className="mh-text">
            <h1>{r.name}</h1>
            <p>{r.cuisine} · {r.distance_km} km · {'₹'.repeat(Math.max(1, r.price_band))}</p>
            <div className="mh-stats">
              <span className="mh-rating"><Icon name="star" />{r.rating.toFixed(1)}</span>
              <span><Icon name="clock" />about {r.eta_minutes} min</span>
              <span className={r.is_open ? 'open' : 'shut'}>{r.is_open ? 'Open now' : `Closed · ${r.open_hours}`}</span>
            </div>
          </div>
        </header>
      )}
      {r && !r.is_open && <p className="notice" role="status">This restaurant is closed right now, so it can't take orders. You can still look at the menu.</p>}
      {data && (
        <>
          <div className="menu-tools">
            <p className="muted small">{data.dishes.length} dishes for you{data.hidden.count > 0 ? ` · ${data.hidden.count} hidden for your diet or allergies` : ''}</p>
            <div className="seg" role="radiogroup" aria-label="Sort dishes">
              {(['best', 'price', 'fast'] as Sort[]).map((s) => (
                <button key={s} type="button" role="radio" aria-checked={sort === s} className={sort === s ? 'on' : ''} onClick={() => setSort(s)}>
                  {s === 'best' ? 'Top rated' : s === 'price' ? 'Price' : 'Fastest'}
                </button>
              ))}
            </div>
          </div>
          {dishes.length === 0 ? <div className="empty"><Icon name="shield" /><p>Nothing on this menu fits your diet and allergies.</p></div> : (
            <div className="grid-d">{dishes.map((d) => <DishCard key={d.id} dish={d} showRestaurant={false} />)}</div>
          )}
        </>
      )}
      {!data && !error && <div className="grid-d">{Array.from({ length: 6 }, (_, i) => <div key={i} className="dish-card skeleton" />)}</div>}
      {cartHere && !panelOpen && (
        <button className="cart-bar" type="button" onClick={() => setPanelOpen(true)}>
          <span><b>{cart.item_count} item{cart.item_count > 1 ? 's' : ''}</b> · ₹{cart.total} · {cart.restaurant?.name}</span>
          <span>View cart <Icon name="send" /></span>
        </button>
      )}
    </main>
  );
}
