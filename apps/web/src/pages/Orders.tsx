import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { DishImage } from '../components/DishCard';
import { Icon } from '../components/Icon';
import { api, errorMessage } from '../lib/api';
import type { Order } from '../lib/types';

export function Orders() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<{ orders: Order[] }>('/orders').then((r) => setOrders(r.orders)).catch((e) => setError(errorMessage(e))); }, []);

  return (
    <main className="page">
      <h1 className="page-title">Your orders</h1>
      {error && <p className="form-error" role="alert">{error}</p>}
      {orders === null && !error && <p className="muted">Loading your orders…</p>}
      {orders?.length === 0 && <div className="empty-state"><Icon name="bag" /><p>No orders yet. <Link to="/">Ask Genie</Link> for something you'd like.</p></div>}
      <ul className="order-list">
        {orders?.map((o) => (
          <li key={o.order_id}>
            <Link to={`/orders/${o.order_id}`} className="order-card">
              <span className="oc-thumbs">{o.items.slice(0, 2).map((i) => <DishImage key={i.dish_id} name={i.name} className="thumb" />)}</span>
              <div className="oc-info">
                <b>{o.restaurant.name}</b>
                <span className="oc-items">{o.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</span>
                <span className="oc-when">{new Date(o.placed_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} · {o.order_id}</span>
              </div>
              <div className="oc-side">
                <b>₹{o.total}</b>
                <span className={`status s-${o.status.toLowerCase()}`}>{o.status_label}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </main>
  );
}
