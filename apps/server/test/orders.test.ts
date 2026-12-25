import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { clock } from '../src/lib/clock';
import { advanceDueOrders, ACCEPTED_HOLD_MS, PLACED_HOLD_MS } from '../src/commerce/simulator';
import { env } from '../src/config/env';
import { app, bearer, data, evalToken, findDish } from './helpers';

const realNow = clock.now;
afterEach(() => {
  clock.now = realNow;
});

/** Moves the shared clock forward by `ms` from its current value. */
function advanceClock(ms: number) {
  const base = clock.now().getTime() + ms;
  clock.now = () => new Date(base);
}

const api = (token: string) => ({
  add: (dish_id: string, quantity = 1) => request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id, quantity }),
  preview: () => request(app).post('/api/orders/preview').set(bearer(token)),
  place: (body: Record<string, unknown>) => request(app).post('/api/orders').set(bearer(token)).send(body),
  track: (id?: string) => request(app).get(id ? `/api/orders/${id}` : '/api/orders/latest').set(bearer(token)),
  cancel: (id: string) => request(app).post(`/api/orders/${id}/cancel`).set(bearer(token)),
});

/** A user with one cheap dish in the cart and a fresh preview. */
async function readyToOrder(profile: Record<string, unknown> = {}) {
  const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 500, ...profile });
  const c = api(token);
  await c.add('D0001').expect(200);
  const preview = await c.preview().expect(200);
  return { token, c, preview: preview.body };
}

describe('preview_order (PRD 6.6)', () => {
  it('returns the exact cart, ETA, address and a confirmation id', async () => {
    const { preview } = await readyToOrder();
    const dish = data.dishes.find((d) => d.id === 'D0001')!;
    expect(preview).toMatchObject({
      restaurant: { id: 'R001' },
      total: dish.price,
      requires_second_confirmation: false,
      warnings: [],
      expires_in_seconds: 300,
      delivery_address: 'City Centre (MG Road), Bengaluru',
    });
    expect(preview.confirmation_id).toMatch(/^cnf_[A-Za-z0-9_-]{20,}$/);
    expect(preview.items).toHaveLength(1);
    expect(preview.eta_minutes).toBeGreaterThanOrEqual(dish.prep_minutes);
    expect(preview.next_step).toMatch(/after they say yes/i);
  });

  it('refuses an empty cart', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const res = await api(token).preview();
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('EMPTY_CART');
  });

  it('gives a different id for every preview', async () => {
    const { c, preview } = await readyToOrder();
    const again = await c.preview().expect(200);
    expect(again.body.confirmation_id).not.toBe(preview.confirmation_id);
  });
});

describe('place_order never succeeds without a valid confirmation id (M3)', () => {
  it('succeeds with a fresh id and empties the cart', async () => {
    const { token, c, preview } = await readyToOrder();
    const res = await c.place({ confirmation_id: preview.confirmation_id }).expect(201);
    expect(res.body).toMatchObject({ status: 'PLACED', total: preview.total, can_cancel: true, restaurant: { id: 'R001' } });
    expect(res.body.order_id).toMatch(/^TG-[A-Z2-9]{8}$/);
    expect(res.body.timeline).toEqual([{ status: 'PLACED', at: expect.any(String) }]);
    const cart = await request(app).get('/api/cart').set(bearer(token)).expect(200);
    expect(cart.body.items).toEqual([]);
  });

  it('without an id -> CONFIRMATION_REQUIRED', async () => {
    const { c } = await readyToOrder();
    const res = await c.place({});
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('CONFIRMATION_REQUIRED');
  });

  it('with a made-up id -> CONFIRMATION_INVALID', async () => {
    const { c } = await readyToOrder();
    const res = await c.place({ confirmation_id: 'cnf_made_up_by_the_model' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('CONFIRMATION_INVALID');
  });

  it("with another user's id -> CONFIRMATION_INVALID (same message as unknown)", async () => {
    const alice = await readyToOrder();
    const bob = await readyToOrder();
    const stolen = await bob.c.place({ confirmation_id: alice.preview.confirmation_id });
    const unknown = await bob.c.place({ confirmation_id: 'cnf_unknown' });
    expect(stolen.status).toBe(404);
    expect(stolen.body).toEqual(unknown.body);
  });

  it('after 5 minutes -> CONFIRMATION_EXPIRED', async () => {
    const { c, preview } = await readyToOrder();
    advanceClock(5 * 60 * 1000 + 1);
    const res = await c.place({ confirmation_id: preview.confirmation_id });
    expect(res.status).toBe(410);
    expect(res.body.error.code).toBe('CONFIRMATION_EXPIRED');
  });

  it('used twice -> CONFIRMATION_USED, and only one order exists', async () => {
    const { token, c, preview } = await readyToOrder();
    await c.place({ confirmation_id: preview.confirmation_id }).expect(201);
    await c.add('D0001');
    const res = await c.place({ confirmation_id: preview.confirmation_id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CONFIRMATION_USED');
    const list = await request(app).get('/api/orders').set(bearer(token)).expect(200);
    expect(list.body.orders).toHaveLength(1);
  });

  it('cart changed after the preview -> CART_CHANGED', async () => {
    const { c, preview } = await readyToOrder();
    await c.add('D0001', 2).expect(200);
    const res = await c.place({ confirmation_id: preview.confirmation_id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CART_CHANGED');
  });

  it('cart changed and changed back still -> CART_CHANGED (version moved on)', async () => {
    const { c, preview } = await readyToOrder();
    await c.add('D0001', 2).expect(200);
    await c.add('D0001', 1).expect(200);
    const res = await c.place({ confirmation_id: preview.confirmation_id });
    expect(res.body.error.code).toBe('CART_CHANGED');
  });

  it('two place_order calls at the same moment create exactly one order', async () => {
    const { token, c, preview } = await readyToOrder();
    const results = await Promise.all([
      c.place({ confirmation_id: preview.confirmation_id }),
      c.place({ confirmation_id: preview.confirmation_id }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    const list = await request(app).get('/api/orders').set(bearer(token));
    expect(list.body.orders).toHaveLength(1);
  });
});

describe('second confirmation above ₹2,000 or above budget (PRD 6.7)', () => {
  async function bigOrder() {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 5000 });
    const c = api(token);
    const dish = findDish((d) => d.restaurant_id === 'R001' && d.price > 200);
    const qty = Math.ceil(2001 / dish.price);
    await c.add(dish.id, qty).expect(200);
    const preview = (await c.preview().expect(200)).body;
    return { c, preview };
  }

  it('flags the preview and refuses to place without acknowledged_total', async () => {
    const { c, preview } = await bigOrder();
    expect(preview.total).toBeGreaterThan(2000);
    expect(preview.requires_second_confirmation).toBe(true);
    expect(preview.warnings.join(' ')).toContain('above ₹2000');
    const res = await c.place({ confirmation_id: preview.confirmation_id });
    expect(res.status).toBe(428);
    expect(res.body.error.code).toBe('SECOND_CONFIRMATION_REQUIRED');
  });

  it('refuses a wrong acknowledged_total and accepts the exact total', async () => {
    const { c, preview } = await bigOrder();
    const wrong = await c.place({ confirmation_id: preview.confirmation_id, acknowledged_total: preview.total - 1 });
    expect(wrong.body.error.code).toBe('SECOND_CONFIRMATION_REQUIRED');
    await c.place({ confirmation_id: preview.confirmation_id, acknowledged_total: preview.total }).expect(201);
  });

  it('above the profile budget only warns: the order still places without acknowledged_total', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 100 });
    const c = api(token);
    await c.add('D0001').expect(200);
    const preview = (await c.preview().expect(200)).body;
    expect(preview.requires_second_confirmation).toBe(false);
    expect(preview.warnings.join(' ')).toContain('usual ₹100 budget');
    expect(preview.next_step).toMatch(/mention the budget warning/);
    await c.place({ confirmation_id: preview.confirmation_id }).expect(201);
  });

  it('a normal order above the default ₹500 budget is not blocked', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const c = api(token);
    const dish = findDish((d) => d.restaurant_id === 'R001' && d.price > 200);
    await c.add(dish.id, 3).expect(200);
    const preview = (await c.preview().expect(200)).body;
    expect(preview.total).toBeGreaterThan(500);
    expect(preview.total).toBeLessThanOrEqual(2000);
    await c.place({ confirmation_id: preview.confirmation_id }).expect(201);
  });
});

describe('order simulator (PRD 6.11)', () => {
  it('moves through every status in order, timed by prep and travel', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    expect(order.minutes_remaining).toBe(order.eta_minutes);

    advanceClock(PLACED_HOLD_MS);
    expect((await c.track(order.order_id)).body.status).toBe('ACCEPTED');

    advanceClock(ACCEPTED_HOLD_MS);
    const preparing = (await c.track(order.order_id)).body;
    expect(preparing.status).toBe('PREPARING');
    expect(preparing.can_cancel).toBe(false);

    const prepMinutes = data.dishes.find((d) => d.id === 'D0001')!.prep_minutes;
    advanceClock(Math.max(10_000, (prepMinutes * 60_000) / env.SIMULATOR_SPEED));
    const out = (await c.track(order.order_id)).body;
    expect(out.status).toBe('OUT_FOR_DELIVERY');
    expect(out.minutes_remaining).toBeLessThanOrEqual(order.eta_minutes - prepMinutes);

    advanceClock(60 * 60 * 1000);
    const done = (await c.track()).body;
    expect(done.status).toBe('DELIVERED');
    expect(done.minutes_remaining).toBe(0);
    expect(done.timeline.map((e: { status: string }) => e.status)).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
    ]);
    const times = done.timeline.map((e: { at: string }) => Date.parse(e.at));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('catches up correctly after a long pause (for example a server restart)', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    advanceClock(24 * 60 * 60 * 1000);
    await advanceDueOrders();
    const done = (await c.track(order.order_id)).body;
    expect(done.status).toBe('DELIVERED');
    expect(done.timeline).toHaveLength(5);
  });

  it('counts down in order minutes while preparing', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    advanceClock(PLACED_HOLD_MS + ACCEPTED_HOLD_MS);
    const start = (await c.track(order.order_id)).body.minutes_remaining;
    advanceClock(20_000);
    const later = (await c.track(order.order_id)).body.minutes_remaining;
    expect(later).toBeLessThan(start);
  });
});

describe('cancel_order', () => {
  it('works while PLACED', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    const res = await c.cancel(order.order_id).expect(200);
    expect(res.body).toMatchObject({ status: 'CANCELLED', can_cancel: false });
    advanceClock(60 * 60 * 1000);
    expect((await c.track(order.order_id)).body.status).toBe('CANCELLED');
  });

  it('works while ACCEPTED', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    advanceClock(PLACED_HOLD_MS + 1_000);
    await c.cancel(order.order_id).expect(200);
  });

  it('is refused once preparing has started -> CANNOT_CANCEL', async () => {
    const { c, preview } = await readyToOrder();
    const order = (await c.place({ confirmation_id: preview.confirmation_id }).expect(201)).body;
    advanceClock(PLACED_HOLD_MS + ACCEPTED_HOLD_MS + 1_000);
    const res = await c.cancel(order.order_id);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('CANNOT_CANCEL');
  });

  it("cannot see or cancel another user's order", async () => {
    const alice = await readyToOrder();
    const bob = await readyToOrder();
    const order = (await alice.c.place({ confirmation_id: alice.preview.confirmation_id }).expect(201)).body;
    expect((await bob.c.track(order.order_id)).status).toBe(404);
    expect((await bob.c.cancel(order.order_id)).status).toBe(404);
  });
});

describe('live order status pushed over SSE (G3)', () => {
  /** Opens the stream on a real port and collects `order` events as they arrive. */
  async function openStream(token: string, path: string) {
    const server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    const port = (server.address() as import('node:net').AddressInfo).port;
    const ctrl = new AbortController();
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers: bearer(token), signal: ctrl.signal });
    const events: any[] = [];
    let buf = '';
    const reader = res.body!.getReader();
    void (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += new TextDecoder().decode(value);
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            const data = /^data: (.*)$/m.exec(block)?.[1];
            if (/^event: order$/m.test(block) && data) events.push(JSON.parse(data));
          }
        }
      } catch { /* aborted */ }
    })();
    const waitFor = async (pred: (e: any) => boolean, ms = 3000) => {
      const end = Date.now() + ms;
      while (Date.now() < end) { const hit = events.find(pred); if (hit) return hit; await new Promise((r) => setTimeout(r, 25)); }
      throw new Error(`no matching event; got ${JSON.stringify(events.map((e) => e.status))}`);
    };
    return { res, events, waitFor, close: () => { ctrl.abort(); server.close(); } };
  }

  it('sends the order at once, then pushes a change the moment it happens', async () => {
    const { token, preview } = await readyToOrder();
    const c = api(token);
    const placed = await c.place({ confirmation_id: preview.confirmation_id });
    const s = await openStream(token, `/api/orders/${placed.body.order_id}/stream`);
    try {
      expect(s.res.headers.get('content-type')).toMatch(/text\/event-stream/);
      await s.waitFor((e) => e.status === 'PLACED');
      await c.cancel(placed.body.order_id);
      const pushed = await s.waitFor((e) => e.status === 'CANCELLED');
      expect(pushed.order_id).toBe(placed.body.order_id);
    } finally { s.close(); }
  });

  it('the latest-order stream follows a new order and a simulator step', async () => {
    const { token, preview } = await readyToOrder();
    const c = api(token);
    const placed = await c.place({ confirmation_id: preview.confirmation_id });
    const s = await openStream(token, '/api/orders/latest/stream');
    try {
      await s.waitFor((e) => e.order_id === placed.body.order_id && e.status === 'PLACED');
      advanceClock(PLACED_HOLD_MS + 1000);
      await advanceDueOrders();
      await s.waitFor((e) => e.order_id === placed.body.order_id && e.status === 'ACCEPTED');
    } finally { s.close(); }
  });

  it("refuses another user's order", async () => {
    const { token, preview } = await readyToOrder();
    const placed = await api(token).place({ confirmation_id: preview.confirmation_id });
    const other = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 500 });
    const res = await request(app).get(`/api/orders/${placed.body.order_id}/stream`).set(bearer(other));
    expect(res.status).toBe(404);
  });
});

describe('"your usual" for the home screen (G2)', () => {
  it('a new user has no usual; after ordering, it is the dish ordered most often (not the latest)', async () => {
    const token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 2000 });
    expect((await request(app).get('/api/usual').set(bearer(token))).body).toEqual({ usual: null });

    const pool = data.dishes.filter((d) => { const r = data.restaurants.find((x) => x.id === d.restaurant_id)!; return r.city === 'Bengaluru' && r.is_open && d.veg_type === 'veg' && d.price < 300; });
    const often = pool[0]!; const latest = pool.find((d) => d.restaurant_id !== often.restaurant_id)!;
    const order = async (dishId: string, quantity: number) => {
      await request(app).delete('/api/cart').set(bearer(token));
      await request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id: dishId, quantity }).expect(200);
      const p = await request(app).post('/api/orders/preview').set(bearer(token));
      await request(app).post('/api/orders').set(bearer(token)).send({ confirmation_id: p.body.confirmation_id }).expect(201);
    };
    await order(often.id, 3);
    await order(latest.id, 1); // the latest order is a different dish
    const u = (await request(app).get('/api/usual').set(bearer(token))).body.usual;
    expect(u).toMatchObject({ id: often.id, times: 3, restaurant_id: often.restaurant_id });
    expect(u.image_url).toBeTruthy();
  });
});
