import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { dishImagePath } from '@twiggy/shared';
import { api, errorMessage } from '../lib/api';
import { subscribe, useDemoSpeed } from '../lib/live';
import type { Order } from '../lib/types';
import { Icon, type IconName } from './Icon';

type Status = Order['status'];

const STAGES: Array<{ status: Exclude<Status, 'CANCELLED'>; label: string; icon: IconName; detail: (o: Order) => string }> = [
  { status: 'PLACED', label: 'Order placed', icon: 'receipt', detail: (o) => `Sent to ${o.restaurant.name}` },
  { status: 'ACCEPTED', label: 'Accepted', icon: 'store', detail: (o) => `${o.restaurant.name} confirmed your order` },
  { status: 'PREPARING', label: 'Being prepared', icon: 'chef', detail: () => 'Cooked fresh and packed' },
  { status: 'OUT_FOR_DELIVERY', label: 'On the way', icon: 'scooter', detail: () => 'Your rider is heading to you' },
  { status: 'DELIVERED', label: 'Delivered', icon: 'home', detail: () => 'Enjoy your meal' },
];
const INDEX: Record<Status, number> = { PLACED: 0, ACCEPTED: 1, PREPARING: 2, OUT_FOR_DELIVERY: 3, DELIVERED: 4, CANCELLED: -1 };

function headline(o: Order): [string, string] {
  switch (o.status) {
    case 'PLACED': return ['Order placed', `Waiting for ${o.restaurant.name} to accept.`];
    case 'ACCEPTED': return ['Restaurant accepted', `${o.restaurant.name} is starting on your order.`];
    case 'PREPARING': return o.stage_progress >= 0.7 ? ['Almost ready', 'Your food is being packed for the rider.'] : ['Being prepared', 'Your food is being cooked fresh.'];
    case 'OUT_FOR_DELIVERY': return ['On the way', 'Your rider has picked up your order.'];
    case 'DELIVERED': return ['Delivered', 'Enjoy your meal!'];
    default: return ['Order cancelled', 'Cancelled before cooking started. Nothing charged.'];
  }
}

/** Overall progress from 0 to 1 across the four moving stages. */
function overall(o: Order): number {
  if (o.status === 'DELIVERED') return 1;
  if (o.status === 'CANCELLED') return 0;
  return Math.min(1, (INDEX[o.status] + Math.min(1, Math.max(0, o.stage_progress))) / 4);
}

const time = (iso?: string) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');

/** Minutes-left ring: the ring fills as the order moves along. */
function EtaRing({ order }: { order: Order }) {
  const r = 34;
  const c = 2 * Math.PI * r;
  const p = overall(order);
  const done = order.status === 'DELIVERED';
  const cancelled = order.status === 'CANCELLED';
  return (
    <div className={`jn-ring${done ? ' done' : ''}${cancelled ? ' cancelled' : ''}`} aria-label={done ? 'Delivered' : cancelled ? 'Cancelled' : `${order.minutes_remaining} minutes left`}>
      <svg viewBox="0 0 80 80" aria-hidden="true">
        <circle className="bg" cx="40" cy="40" r={r} />
        <circle className="fg" cx="40" cy="40" r={r} strokeDasharray={c} strokeDashoffset={c * (1 - p)} />
      </svg>
      <span className="jn-ring-in">
        {done ? <Icon name="check" /> : cancelled ? <Icon name="close" /> : <><b key={order.minutes_remaining} className="jn-tick">{order.minutes_remaining}</b><i>min</i></>}
      </span>
    </div>
  );
}

/** Live order tracking: status, countdown, route, timeline and the order itself (G3). */
export function Journey({ initial, onChange }: { initial: Order; onChange?: (o: Order) => void }) {
  const [order, setOrder] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const speed = useDemoSpeed();
  const final = order.status === 'DELIVERED' || order.status === 'CANCELLED';

  useEffect(() => { setOrder(initial); }, [initial.order_id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onChange?.(order); }, [order, onChange]);
  // Pushed by the server (SSE) the moment the order changes; polls only if streaming fails.
  useEffect(() => {
    if (final) return;
    return subscribe(`/api/orders/${order.order_id}/stream`, `/orders/${order.order_id}`, (o) => {
      fromStream.current = true;
      // Seen live before the end (even if only in its last stage): the delivery is worth a small celebration.
      if (o.status !== 'DELIVERED' && o.status !== 'CANCELLED') watchedLive.current = true;
      setOrder(o);
    });
  }, [order.order_id, final]);

  const cancel = async () => {
    setError('');
    setBusy(true);
    try { setOrder(await api<Order>(`/orders/${order.order_id}/cancel`, { method: 'POST' })); } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  };

  // Confetti once, at the moment this order is delivered while you watch (not when reopening an old order).
  const before = useRef(order.status);
  const fromStream = useRef(false);
  const watchedLive = useRef(false);
  const [celebrate, setCelebrate] = useState(false);
  useEffect(() => {
    // Only when the delivery happens while you watch: opening an old order from a stale snapshot
    // (it jumps straight to Delivered) is not a moment to celebrate.
    if (before.current !== 'DELIVERED' && order.status === 'DELIVERED' && watchedLive.current) setCelebrate(true);
    if (order.status !== 'DELIVERED' && order.status !== 'CANCELLED' && fromStream.current) watchedLive.current = true;
    before.current = order.status;
  }, [order.status]);
  // Progress glides for as long as the server takes to send the next update, so motion never steps.
  const glide = Math.min(15_000, Math.max(3_000, Math.round(60_000 / speed))) + 400;

  const [title, sub] = headline(order);
  const current = INDEX[order.status];
  const at = (s: Status) => order.timeline.find((t) => t.status === s)?.at;
  const p = overall(order);
  const cancelled = order.status === 'CANCELLED';

  return (
    <section className={`journey2 s-${order.status.toLowerCase()}`} aria-label={`Order ${order.order_id}`} style={{ '--glide': `${glide}ms` } as CSSProperties}>
      <header className="jn-top">
        {!final && <span className="jn-glow" aria-hidden="true"><i /><i /></span>}
        {celebrate && <span className="jn-confetti" aria-hidden="true">{Array.from({ length: 16 }, (_, i) => <i key={i} style={{ '--i': i } as CSSProperties} />)}</span>}
        <div className="jn-top-text">
          <p className="jn-kicker">{!final && <span className="jn-live"><i />Live</span>}Order {order.order_id}</p>
          <h2 aria-live="polite"><span key={title} className="jn-swap">{title}</span></h2>
          <p className="jn-sub"><span key={sub} className="jn-swap late">{sub}</span></p>
          {/* A real clock time only when the simulator runs in real time; otherwise say plainly that it runs fast. */}
          {!final && (speed === 1
            ? <p className="jn-eta">Arriving by <b>{time(new Date(Date.now() + order.minutes_remaining * 60_000).toISOString())}</b></p>
            : <p className="jn-eta"><Icon name="clock" />Demo runs {speed}× faster: a minute passes every {Math.round(60 / speed)} seconds</p>)}
          {order.status === 'DELIVERED' && <p className="jn-eta">Delivered at <b>{time(order.timeline.find((t) => t.status === 'DELIVERED')?.at)}</b></p>}
        </div>
        <EtaRing order={order} />
      </header>

      {!cancelled && (
        <div className="jn-route" aria-hidden="true">
          <span className="jn-pin store"><Icon name="store" /></span>
          <span className="jn-track">
            <span className="jn-fill" style={{ width: `${p * 100}%` }} />
            {!final && <span className={`jn-mover${order.status === 'OUT_FOR_DELIVERY' ? ' riding' : ''}`} style={{ left: `${p * 100}%` }}><Icon name={order.status === 'OUT_FOR_DELIVERY' ? 'scooter' : order.status === 'PREPARING' ? 'chef' : 'receipt'} /></span>}
          </span>
          <span className={`jn-pin home${order.status === 'DELIVERED' ? ' reached' : ''}`}><Icon name="home" /></span>
        </div>
      )}
      {!cancelled && <div className="jn-route-labels"><span>{order.restaurant.name}</span><span>{order.delivery_address}</span></div>}

      {!cancelled && (
        <ol className="jn-timeline">
          {STAGES.map((s, i) => {
            const state = i < current || order.status === 'DELIVERED' ? 'done' : i === current ? 'now' : 'next';
            return (
              <li key={s.status} className={state} style={state === 'now' ? ({ '--p': Math.min(1, Math.max(0, order.stage_progress)) } as CSSProperties) : undefined}>
                <span className="jt-dot"><Icon name={state === 'done' ? 'check' : s.icon} /></span>
                <div className="jt-text">
                  <b>{s.label}</b>
                  <span>{state === 'next' ? 'Coming up' : s.detail(order)}</span>
                </div>
                <time>{state === 'next' ? '' : time(at(s.status))}</time>
              </li>
            );
          })}
        </ol>
      )}

      <div className="jn-order">
        <p className="jn-h">Your order · {order.restaurant.name}</p>
        <ul>
          {order.items.map((i) => (
            <li key={i.dish_id}><img src={dishImagePath(i.name)} alt="" loading="lazy" /><span>{i.quantity} × {i.name}</span><b>₹{i.line_total}</b></li>
          ))}
        </ul>
        <div className="jn-total"><span>Total</span><b>₹{order.total}</b></div>
        <p className="jn-addr"><Icon name="pin" />{order.delivery_address}</p>
      </div>

      {error && <p className="form-error" role="alert">{error}</p>}
      {order.can_cancel && <button className="btn ghost sm jn-cancel" type="button" disabled={busy} onClick={cancel}>Cancel order</button>}
    </section>
  );
}
