import { useEffect, useRef, useState } from 'react';
import { dishImagePath } from '@twiggy/shared';
import { api, errorMessage } from '../lib/api';
import type { Order } from '../lib/types';
import { Icon, type IconName } from './Icon';

export type Scene = 'placed' | 'cooking' | 'ready' | 'ride' | 'delivered' | 'cancelled';

const STEPS = ['Placed', 'Accepted', 'Preparing', 'On the way', 'Delivered'] as const;
const STEP_OF: Record<Order['status'], number> = { PLACED: 0, ACCEPTED: 1, PREPARING: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4, CANCELLED: -1 };

const STAGE: Record<Scene, { icon: IconName; caption: string }> = {
  placed: { icon: 'receipt', caption: 'Order received' },
  cooking: { icon: 'chef', caption: 'Cooking now' },
  ready: { icon: 'bag', caption: 'Packing your food' },
  ride: { icon: 'scooter', caption: 'On the road' },
  delivered: { icon: 'check', caption: 'Delivered' },
  cancelled: { icon: 'close', caption: 'Cancelled' },
};

export function sceneFor(o: Pick<Order, 'status' | 'stage_progress'>): Scene {
  switch (o.status) {
    case 'PLACED':
    case 'ACCEPTED': return 'placed';
    case 'PREPARING': return o.stage_progress >= 0.7 ? 'ready' : 'cooking';
    case 'OUT_FOR_DELIVERY': return 'ride';
    case 'DELIVERED': return 'delivered';
    default: return 'cancelled';
  }
}

function copyFor(o: Order): [string, string] {
  const r = o.restaurant.name;
  switch (o.status) {
    case 'PLACED': return ['Order placed', `Sent to ${r}. Waiting for them to accept.`];
    case 'ACCEPTED': return ['Restaurant accepted', `${r} has your order and is starting on it.`];
    case 'PREPARING': return o.stage_progress >= 0.7 ? ['Almost ready', 'Packing your food for the rider.'] : ['Being prepared', `${o.items.map((i) => i.name).join(', ')}, made fresh.`];
    case 'OUT_FOR_DELIVERY': return ['On the way', `Your rider is heading to ${o.delivery_address}.`];
    case 'DELIVERED': return ['Delivered. Enjoy!', 'Hope you love it.'];
    default: return ['Order cancelled', 'Cancelled before cooking started. Nothing charged.'];
  }
}

/** The stage picture: the user's own dish photo, gently moving, with a stage badge on top. */
export function PhotoStage({ scene, dish, progress = 0 }: { scene: Scene; dish: string; progress?: number }) {
  const st = STAGE[scene];
  return (
    <div className={`photo-stage ps-${scene}`}>
      <img className="ps-img" src={dishImagePath(dish)} alt="" />
      <div className="ps-badge" aria-hidden="true"><span className="ps-ring" /><Icon name={st.icon} /></div>
      {scene === 'cooking' && <div className="ps-steam" aria-hidden="true"><i /><i /><i /></div>}
      {scene === 'ride' && (
        <div className="ps-route" aria-hidden="true">
          <span className="pr-end"><Icon name="store" /></span>
          <span className="pr-track"><span className="pr-fill" style={{ width: `${Math.max(6, progress * 100)}%` }} /><span className="pr-bike" style={{ left: `${Math.max(6, progress * 100)}%` }}><Icon name="scooter" /></span></span>
          <span className="pr-end"><Icon name="home" /></span>
        </div>
      )}
    </div>
  );
}

/** Live order tracking: polls the order and shows real footage for each stage (G3). */
export function Journey({ initial, onChange }: { initial: Order; onChange?: (o: Order) => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  const [layers, setLayers] = useState<Array<{ key: number; scene: Scene; out: boolean }>>([{ key: 0, scene: sceneFor(initial), out: false }]);
  const keyRef = useRef(1);
  const final = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  useEffect(() => { setOrder(initial); }, [initial.order_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onChange?.(order); }, [order, onChange]);

  useEffect(() => {
    if (final) return;
    const t = setInterval(() => { api<Order>(`/orders/${order.order_id}`).then(setOrder).catch(() => undefined); }, 2000);
    return () => clearInterval(t);
  }, [order.order_id, final]);

  const scene = sceneFor(order);
  useEffect(() => {
    setLayers((ls) => {
      if (ls[ls.length - 1]?.scene === scene) return ls;
      const key = keyRef.current++;
      return [...ls.map((l) => ({ ...l, out: true })), { key, scene, out: false }];
    });
    const t = setTimeout(() => setLayers((ls) => ls.filter((l) => !l.out)), 700);
    return () => clearTimeout(t);
  }, [scene]);

  const cancel = async () => {
    setError('');
    try { setOrder(await api<Order>(`/orders/${order.order_id}/cancel`, { method: 'POST' })); } catch (e) { setError(errorMessage(e)); }
  };

  const [title, sub] = copyFor(order);
  const current = STEP_OF[order.status];
  const caption = scene === 'cancelled' ? '' : STAGE[scene].caption;
  return (
    <section className={`journey${order.status === 'DELIVERED' ? ' is-done' : ''}${order.status === 'CANCELLED' ? ' is-cancelled' : ''}`} aria-label={`Order ${order.order_id}`}>
      <div className="j-stage">
        {layers.map((l) => <div key={l.key} className={`j-layer${l.out ? ' out' : ''}`}><PhotoStage scene={l.scene} dish={order.items[0]?.name ?? ''} progress={order.stage_progress} /></div>)}
        <div className="j-shade" />
        {!final && <span className="j-live"><i />Live</span>}
        {caption && <span className="j-caption">{caption}</span>}
        <div className="j-eta" aria-label={final ? title : `${order.minutes_remaining} minutes left`}>
          {order.status === 'DELIVERED' ? <><Icon name="check" /><span>Done</span></> : order.status === 'CANCELLED' ? <span>Cancelled</span> : <><b>{order.minutes_remaining}</b><span>min</span></>}
        </div>
        {order.status === 'DELIVERED' && <div className="confetti" aria-hidden="true">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>}
      </div>
      <div className="j-body">
        <p className="j-kicker">Order {order.order_id} · {order.restaurant.name}</p>
        <p className="j-title" aria-live="polite">{title}</p>
        <p className="j-sub">{sub}</p>
        {order.status !== 'CANCELLED' && (
          <ol className="j-steps">
            {STEPS.map((s, i) => (
              <li key={s} className={i < current || (current === 4 && i === 4) ? 'done' : i === current ? 'now' : ''}>
                <span className="j-bar"><span style={i === current && current < 4 ? { width: `${Math.max(10, order.stage_progress * 100)}%` } : undefined} /></span>
                <span className="j-lbl">{s}</span>
              </li>
            ))}
          </ol>
        )}
        <ul className="j-items">
          {order.items.map((i) => (
            <li key={i.dish_id}><img src={dishImagePath(i.name)} alt="" loading="lazy" /><span>{i.quantity} × {i.name}</span><b>₹{i.line_total}</b></li>
          ))}
          <li className="j-total"><span>Total</span><b>₹{order.total}</b></li>
        </ul>
        {error && <p className="form-error" role="alert">{error}</p>}
        {order.can_cancel && <div className="j-actions"><button className="btn ghost sm" type="button" onClick={cancel}>Cancel order</button></div>}
      </div>
    </section>
  );
}
