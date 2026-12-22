import { useEffect, useRef, useState } from 'react';
import { scenes } from '../scenes/scenes';
import { api, errorMessage } from '../lib/api';
import type { Order } from '../lib/types';
import { Icon } from './Icon';
import { Lottie } from './Lottie';

export type Scene = 'placed' | 'accepted' | 'cooking' | 'ready' | 'ride' | 'delivered' | 'cancelled';

const STEPS = ['Placed', 'Accepted', 'Preparing', 'On the way', 'Delivered'] as const;
const STEP_OF: Record<Order['status'], number> = { PLACED: 0, ACCEPTED: 1, PREPARING: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4, CANCELLED: -1 };

function sceneFor(o: Order): Scene {
  switch (o.status) {
    case 'PLACED': return 'placed';
    case 'ACCEPTED': return 'accepted';
    case 'PREPARING': return o.stage_progress >= 0.72 ? 'ready' : 'cooking';
    case 'OUT_FOR_DELIVERY': return 'ride';
    case 'DELIVERED': return 'delivered';
    default: return 'cancelled';
  }
}

function copyFor(scene: Scene, o: Order): [string, string] {
  const r = o.restaurant.name;
  switch (scene) {
    case 'placed': return ['Order placed', `Confirmed and sent to ${r}`];
    case 'accepted': return ['Restaurant accepted', `${r} has your order`];
    case 'cooking': return ['Chef is cooking', `${o.items.map((i) => i.name).join(', ')}, made fresh`];
    case 'ready': return ['Food is ready', 'Your rider is picking it up'];
    case 'ride': return ['Your rider is on the way', `Heading to ${o.delivery_address}`];
    case 'delivered': return ['Delivered. Enjoy!', 'How was your meal?'];
    default: return ['Order cancelled', 'Cancelled before cooking started. Nothing charged.'];
  }
}

export function SceneView({ scene }: { scene: Scene }) {
  const html = (h: string) => <div className="lt-html" dangerouslySetInnerHTML={{ __html: h }} />;
  switch (scene) {
    case 'placed': return <div className="lt lt-placed"><Lottie name="approved" className="lt-main" /></div>;
    case 'accepted': return <div className="lt lt-accepted"><Lottie name="cafe" className="lt-main" /></div>;
    case 'cooking':
      return (
        <div className="lt lt-cooking">
          {html(scenes.kitchenBack())}
          <Lottie name="chef" className="ck-chef" />
          {html(scenes.kitchenFront())}
          <Lottie name="wok" className="ck-wok" />
          {html(scenes.steam())}
        </div>
      );
    case 'ready': return <div className="lt lt-ready"><Lottie name="waiting" className="lt-main" /></div>;
    case 'ride': return <div className="lt lt-ride">{html(scenes.rideBack())}<Lottie name="pickup" className="lt-main lt-rider" /></div>;
    case 'delivered': return <div className="lt lt-delivered"><Lottie name="door" className="lt-main" />{html(scenes.celebrate())}</div>;
    default: return <div className="lt lt-placed" />;
  }
}

/** Live order tracking: polls the order and animates each stage (PRD 6.11, G3). */
export function Journey({ initial, onDone }: { initial: Order; onDone?: () => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  const [layers, setLayers] = useState<Array<{ key: number; scene: Scene; out: boolean }>>([{ key: 0, scene: sceneFor(initial), out: false }]);
  const keyRef = useRef(1);
  const final = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  useEffect(() => {
    if (final) { onDone?.(); return; }
    const t = setInterval(() => {
      api<Order>(`/orders/${order.order_id}`).then(setOrder).catch(() => undefined);
    }, 2000);
    return () => clearInterval(t);
  }, [order.order_id, final, onDone]);

  const scene = sceneFor(order);
  useEffect(() => {
    setLayers((ls) => {
      if (ls[ls.length - 1]?.scene === scene) return ls;
      const key = keyRef.current++;
      return [...ls.map((l) => ({ ...l, out: true })), { key, scene, out: false }];
    });
    const t = setTimeout(() => setLayers((ls) => ls.filter((l) => !l.out)), 600);
    return () => clearTimeout(t);
  }, [scene]);

  const cancel = async () => {
    setError('');
    try { setOrder(await api<Order>(`/orders/${order.order_id}/cancel`, { method: 'POST' })); } catch (e) { setError(errorMessage(e)); }
  };

  const [title, sub] = copyFor(scene, order);
  const current = STEP_OF[order.status];
  return (
    <section className={`journey enter${order.status === 'DELIVERED' ? ' is-done' : ''}`} aria-label={`Order ${order.order_id}`}>
      <div className="j-top">
        <div>
          <p className="j-kicker">Order {order.order_id} · {order.restaurant.name}</p>
          <p className="j-title" aria-live="polite">{title}</p>
          <p className="j-sub">{sub}</p>
        </div>
        <div className="j-eta" aria-label={final ? title : `${order.minutes_remaining} minutes left`}>
          {order.status === 'DELIVERED' ? <><Icon name="check" /><span>Done</span></> : order.status === 'CANCELLED' ? <span>Cancelled</span> : <><b className="j-min">{order.minutes_remaining}</b><span>min</span></>}
        </div>
      </div>
      <div className="j-stage">
        {layers.map((l) => (
          <div key={l.key} className={`j-layer in${l.out ? ' out' : ''}`}><SceneView scene={l.scene} /></div>
        ))}
      </div>
      <ol className="j-steps">
        {STEPS.map((s, i) => (
          <li key={s} className={i < current || (current === 4 && i === 4) ? 'done' : i === current ? 'now' : ''}>
            <span className="j-dot" style={i === current && current < 4 ? ({ '--p': Math.max(0.12, order.stage_progress) } as React.CSSProperties) : undefined} />
            <span className="j-lbl">{s}</span>
          </li>
        ))}
      </ol>
      {error && <p className="form-error" role="alert">{error}</p>}
      {order.can_cancel && <div className="j-actions"><button className="btn ghost sm" type="button" onClick={cancel}>Cancel order</button></div>}
    </section>
  );
}
