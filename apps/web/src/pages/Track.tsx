import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Journey } from '../components/Journey';
import { api, errorMessage } from '../lib/api';
import type { Order } from '../lib/types';

export function Track() {
  const { id = '' } = useParams();
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api<Order>(`/orders/${id}`).then(setOrder).catch((e) => setError(errorMessage(e))); }, [id]);

  return (
    <main className="page track-page">
      <Link to="/orders" className="back-link"><Icon name="back" />All orders</Link>
      {error && <p className="form-error" role="alert">{error}</p>}
      {order && (
        <>
          <Journey initial={order} />
          <div className="row-card"><span className="avatar" aria-hidden="true"><Icon name="store" /></span><div className="grow"><b>{order.restaurant.name}</b><span className="muted small">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} · ₹{order.total}</span></div></div>
        </>
      )}
    </main>
  );
}
