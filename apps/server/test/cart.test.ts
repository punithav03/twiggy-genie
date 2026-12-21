import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { addToCart } from '../src/commerce/cart';
import { shopperFromUser } from '../src/commerce/shopper';
import { userFromAccessToken } from '../src/auth/sessions';
import { app, bearer, data, evalToken, findDish, signUp } from './helpers';

const add = (token: string, body: Record<string, unknown>) =>
  request(app).post('/api/cart/items').set(bearer(token)).send(body);

describe('add_to_cart checks, in order (PRD 6.5)', () => {
  it('1. unknown dish -> NOT_FOUND', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const res = await add(t, { dish_id: 'D9999' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('2. dish from any closed restaurant -> RESTAURANT_CLOSED', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const closedIds = data.restaurants.filter((r) => !r.is_open).map((r) => r.id);
    expect(closedIds).toHaveLength(9);
    for (const rid of closedIds) {
      const dish = data.dishes.find((d) => d.restaurant_id === rid)!;
      const res = await add(t, { dish_id: dish.id });
      expect(res.status, rid).toBe(409);
      expect(res.body.error.code).toBe('RESTAURANT_CLOSED');
    }
  });

  it('3. non-veg dish for a veg user -> DIET_CONFLICT', async () => {
    const t = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const dish = findDish((d) => d.veg_type === 'nonveg');
    const res = await add(t, { dish_id: dish.id });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('DIET_CONFLICT');
  });

  it('3. egg dish: refused for veg and Jain, allowed for eggetarian', async () => {
    const dish = findDish((d) => d.veg_type === 'egg'); // users below avoid no allergens
    for (const diet of ['veg', 'jain']) {
      const t = await evalToken({ diet, allergens: [], city: 'Bengaluru' });
      expect((await add(t, { dish_id: dish.id })).body.error.code).toBe('DIET_CONFLICT');
    }
    const ok = await evalToken({ diet: 'eggetarian', allergens: [], city: 'Bengaluru' });
    expect((await add(ok, { dish_id: dish.id })).status).toBe(200);
  });

  it('3. veg but not Jain-friendly dish for a Jain user -> DIET_CONFLICT', async () => {
    const t = await evalToken({ diet: 'jain', allergens: [], city: 'Bengaluru' });
    const dish = findDish((d) => d.veg_type === 'veg' && !d.jain_friendly);
    expect((await add(t, { dish_id: dish.id })).body.error.code).toBe('DIET_CONFLICT');
  });

  it.each(['peanut', 'dairy', 'gluten', 'soy', 'tree_nut', 'egg', 'shellfish'])(
    '4. dish with %s for a user avoiding it -> ALLERGEN_CONFLICT',
    async (allergen) => {
      const t = await evalToken({ diet: 'nonveg', allergens: [allergen], city: 'Bengaluru' });
      const dish = findDish((d) => d.allergens.includes(allergen));
      const res = await add(t, { dish_id: dish.id });
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('ALLERGEN_CONFLICT');
      expect(res.body.error.details.allergens).toContain(allergen);
    },
  );

  it('4. allergens mentioned in the conversation are enforced too', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const shopper = shopperFromUser((await userFromAccessToken(token))!);
    const dish = findDish((d) => d.allergens.includes('peanut'));
    await expect(addToCart(shopper, { dish_id: dish.id }, { extraAllergens: ['peanuts'] })).rejects.toMatchObject({
      code: 'ALLERGEN_CONFLICT',
    });
  });

  it('5. dish from a second restaurant -> DIFFERENT_RESTAURANT, unless replace_cart', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const first = findDish((d) => d.restaurant_id === 'R001');
    const second = findDish((d) => d.restaurant_id === 'R019');
    await add(t, { dish_id: first.id }).expect(200);
    const res = await add(t, { dish_id: second.id });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DIFFERENT_RESTAURANT');

    const replaced = await add(t, { dish_id: second.id, replace_cart: true }).expect(200);
    expect(replaced.body.restaurant.id).toBe('R019');
    expect(replaced.body.items.map((i: { dish_id: string }) => i.dish_id)).toEqual([second.id]);
  });

  it('6. total above the limit stated in the conversation -> OVER_LIMIT', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const shopper = shopperFromUser((await userFromAccessToken(token))!);
    const dish = findDish((d) => d.price > 150 && d.price < 300 && d.allergens.length === 0);
    await expect(addToCart(shopper, { dish_id: dish.id, quantity: 2 }, { maxTotal: 300 })).rejects.toMatchObject({
      code: 'OVER_LIMIT',
    });
    await expect(addToCart(shopper, { dish_id: dish.id, quantity: 1 }, { maxTotal: 300 })).resolves.toMatchObject({
      total: dish.price,
    });
  });

  it('checks run in order: closed restaurant is reported before a diet conflict', async () => {
    const t = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
    const dish = findDish((d) => d.veg_type === 'nonveg', { open: false });
    expect((await add(t, { dish_id: dish.id })).body.error.code).toBe('RESTAURANT_CLOSED');
  });
});

describe('cart behaviour (PRD 6.4)', () => {
  it('adds, sets quantity, updates, removes and clears', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const [a, b] = data.dishes.filter((d) => d.restaurant_id === 'R001').slice(0, 2);

    let res = await add(t, { dish_id: a!.id }).expect(200);
    expect(res.body).toMatchObject({ item_count: 1, total: a!.price, restaurant: { id: 'R001' } });

    res = await add(t, { dish_id: a!.id, quantity: 3 }).expect(200);
    expect(res.body.items[0].quantity).toBe(3);

    res = await add(t, { dish_id: b!.id }).expect(200);
    expect(res.body.total).toBe(a!.price * 3 + b!.price);
    expect(res.body.eta_minutes).toBeGreaterThan(0);

    res = await request(app).patch(`/api/cart/items/${a!.id}`).set(bearer(t)).send({ quantity: 2 }).expect(200);
    expect(res.body.items.find((i: { dish_id: string }) => i.dish_id === a!.id).quantity).toBe(2);

    res = await request(app).delete(`/api/cart/items/${b!.id}`).set(bearer(t)).expect(200);
    expect(res.body.items).toHaveLength(1);

    res = await request(app).delete('/api/cart').set(bearer(t)).expect(200);
    expect(res.body).toMatchObject({ items: [], total: 0, restaurant: null });
  });

  it('increases the cart version on every change (voids earlier previews)', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const v0 = (await request(app).get('/api/cart').set(bearer(t))).body.version;
    const v1 = (await add(t, { dish_id: 'D0001' })).body.version;
    const v2 = (await add(t, { dish_id: 'D0001', quantity: 2 })).body.version;
    expect(v1).toBeGreaterThan(v0);
    expect(v2).toBeGreaterThan(v1);
  });

  it('rejects quantities outside 1-20', async () => {
    const t = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    expect((await add(t, { dish_id: 'D0001', quantity: 0 })).status).toBe(400);
    expect((await add(t, { dish_id: 'D0001', quantity: 21 })).status).toBe(400);
  });

  it('shows budget left against the profile budget', async () => {
    const t = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 400 });
    const res = await add(t, { dish_id: 'D0001' }).expect(200);
    expect(res.body.budget_left).toBe(400 - res.body.total);
  });
});

describe('per-user isolation (M1)', () => {
  it("one user can never see or change another user's cart", async () => {
    const alice = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const bob = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    await add(alice, { dish_id: 'D0001' }).expect(200);

    const bobCart = await request(app).get('/api/cart').set(bearer(bob)).expect(200);
    expect(bobCart.body.items).toEqual([]);

    const bobEdit = await request(app).patch('/api/cart/items/D0001').set(bearer(bob)).send({ quantity: 5 });
    expect(bobEdit.status).toBe(404);

    const aliceCart = await request(app).get('/api/cart').set(bearer(alice)).expect(200);
    expect(aliceCart.body.items[0].quantity).toBe(1);
  });
});

describe('profile change re-checks the cart', () => {
  it('removes items that break the new allergens', async () => {
    const { agent } = await signUp({ diet: 'nonveg', allergens: [] });
    const dish = findDish((d) => d.allergens.includes('dairy'));
    const safe = findDish((d) => d.restaurant_id === dish.restaurant_id && !d.allergens.includes('dairy'));
    await agent.post('/api/cart/items').send({ dish_id: dish.id }).expect(200);
    await agent.post('/api/cart/items').send({ dish_id: safe.id }).expect(200);

    const res = await agent
      .put('/api/me')
      .send({ name: 'Asha', city: 'Bengaluru', area: 'Koramangala', address: '12 Test Street', diet: 'nonveg', allergens: ['dairy'], budget: 500 })
      .expect(200);
    expect(res.body.removed_from_cart).toEqual([dish.name]);
    const cart = await agent.get('/api/cart').expect(200);
    expect(cart.body.items.map((i: { dish_id: string }) => i.dish_id)).toEqual([safe.id]);
  });
});
