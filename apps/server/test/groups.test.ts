import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { app, bearer, data, evalToken, findDish } from './helpers';

/** A vegetarian, peanut-free host in Bengaluru with one dish in the cart. */
async function hostWithCart() {
  const token = await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  const first = findDish((d, r) => r.city === 'Bengaluru' && d.veg_type === 'veg' && !d.allergens.includes('peanut'));
  await request(app).post('/api/cart/items').set(bearer(token)).send({ dish_id: first.id, quantity: 1 }).expect(200);
  return { token, first };
}
const guest = (code: string) => ({
  view: (gid = 'guest-aaaaaaaa') => request(app).get(`/api/groups/${code}?guest_id=${gid}`),
  add: (dish_id: string, name = 'Ravi', gid = 'guest-aaaaaaaa', quantity = 1) => request(app).post(`/api/groups/${code}/items`).send({ guest_id: gid, name, dish_id, quantity }),
  remove: (id: number, gid = 'guest-aaaaaaaa') => request(app).delete(`/api/groups/${code}/items/${id}?guest_id=${gid}`),
});

describe('group orders (bonus)', () => {
  it('needs sign-in to start a group, but not to join one', async () => {
    await request(app).post('/api/groups').send({}).expect(401);
    const { token } = await hostWithCart();
    const g = await request(app).post('/api/groups').set(bearer(token)).send({}).expect(201);
    const v = await guest(g.body.code).view().expect(200);
    expect(v.body).toMatchObject({ open: true, rules: 'Vegetarian, no peanut' });
    expect(v.body.restaurant.id).toMatch(/^R\d+$/);
  });

  it("a friend's dish goes into the host's cart, with their name", async () => {
    const { token, first } = await hostWithCart();
    const g = (await request(app).post('/api/groups').set(bearer(token)).send({})).body;
    const dish = data.dishes.find((d) => d.restaurant_id === g.restaurant.id && d.id !== first.id && d.veg_type === 'veg' && !d.allergens.includes('peanut'))!;
    const r = await guest(g.code).add(dish.id, 'Ravi', 'guest-aaaaaaaa', 2).expect(201);
    expect(r.body.items).toEqual([expect.objectContaining({ name: 'Ravi', dish_id: dish.id, quantity: 2, mine: true })]);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.items.find((i: any) => i.dish_id === dish.id).quantity).toBe(2);
  });

  it("follows the host's diet and allergies, and the group's restaurant", async () => {
    const { token } = await hostWithCart();
    const g = (await request(app).post('/api/groups').set(bearer(token)).send({})).body;
    const meat = data.dishes.find((d) => d.restaurant_id === g.restaurant.id && d.veg_type === 'nonveg');
    if (meat) expect((await guest(g.code).add(meat.id)).body.error.code).toBe('DIET_CONFLICT');
    const peanut = data.dishes.find((d) => d.restaurant_id === g.restaurant.id && d.veg_type === 'veg' && d.allergens.includes('peanut'));
    if (peanut) expect((await guest(g.code).add(peanut.id)).body.error.code).toBe('ALLERGEN_CONFLICT');
    const elsewhere = data.dishes.find((d) => d.restaurant_id !== g.restaurant.id)!;
    expect((await guest(g.code).add(elsewhere.id)).status).toBe(400);
    const menu = await request(app).get(`/api/groups/${g.code}/menu`).expect(200);
    for (const d of menu.body.dishes) { expect(d.veg_type).toBe('veg'); expect(d.allergens).not.toContain('peanut'); }
  });

  it('friends can remove only their own dishes', async () => {
    const { token, first } = await hostWithCart();
    const g = (await request(app).post('/api/groups').set(bearer(token)).send({})).body;
    const dish = data.dishes.find((d) => d.restaurant_id === g.restaurant.id && d.id !== first.id && d.veg_type === 'veg' && !d.allergens.includes('peanut'))!;
    const added = (await guest(g.code).add(dish.id, 'Ravi')).body.items[0];
    expect((await guest(g.code).remove(added.id, 'guest-bbbbbbbb')).status).toBe(404);
    await guest(g.code).remove(added.id).expect(200);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.items.some((i: any) => i.dish_id === dish.id)).toBe(false);
  });

  it('placing the order closes the group', async () => {
    const { token, first } = await hostWithCart();
    const g = (await request(app).post('/api/groups').set(bearer(token)).send({})).body;
    const preview = await request(app).post('/api/orders/preview').set(bearer(token));
    await request(app).post('/api/orders').set(bearer(token)).send({ confirmation_id: preview.body.confirmation_id }).expect(201);
    expect((await guest(g.code).view()).body.open).toBe(false);
    expect((await guest(g.code).add(first.id)).status).toBe(403);
    expect((await request(app).get('/api/groups/active').set(bearer(token))).body.group).toBeNull();
  });

  it('an unknown link is a clear 404', async () => {
    expect((await guest('GNOPE99').view()).status).toBe(404);
  });
});

describe('group orders: quantities add up (found by code review)', () => {
  it("two friends adding the same dish add to the cart, they don't overwrite it", async () => {
    const { token, first } = await hostWithCart();           // the host already has 1 × first
    const g = (await request(app).post('/api/groups').set(bearer(token)).send({})).body;
    await guest(g.code).add(first.id, 'Ravi', 'guest-aaaaaaaa', 2).expect(201);
    await guest(g.code).add(first.id, 'Priya', 'guest-bbbbbbbb', 1).expect(201);
    const cart = await request(app).get('/api/cart').set(bearer(token));
    expect(cart.body.items.find((i: any) => i.dish_id === first.id).quantity).toBe(4); // 1 + 2 + 1
    // Ravi removes his two: the host's one and Priya's one stay
    const ravis = (await guest(g.code).view('guest-aaaaaaaa')).body.items.find((i: any) => i.mine);
    await guest(g.code).remove(ravis.id, 'guest-aaaaaaaa').expect(200);
    const after = await request(app).get('/api/cart').set(bearer(token));
    expect(after.body.items.find((i: any) => i.dish_id === first.id).quantity).toBe(2);
  });
  it('a bad restaurant id is a clear 4xx, not a crash', async () => {
    const { token } = await hostWithCart();
    const r = await request(app).post('/api/groups').set(bearer(token)).send({ restaurant_id: 5 });
    expect(r.status).toBeLessThan(500);
  });
});
