import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';
import { DEMO_USERS, seedDemoUsers } from '../src/db/seed-demo';
import { app } from './helpers';

const PASSWORD = 'demo-password-for-tests';

describe('demo accounts (README test logins)', () => {
  it('creates three demo users that can sign in, with hashed passwords', async () => {
    await seedDemoUsers(PASSWORD);
    const rows = await db.select().from(users).where(inArray(users.email, DEMO_USERS.map((u) => u.email)));
    expect(rows).toHaveLength(3);
    for (const row of rows) expect(row.passwordHash).toMatch(/^\$argon2id\$/);

    for (const u of DEMO_USERS) {
      const agent = request.agent(app);
      await agent.post('/api/auth/login').send({ email: u.email, password: PASSWORD }).expect(200);
      const me = await agent.get('/api/me').expect(200);
      expect(me.body.user).toMatchObject({ email: u.email, diet: u.diet, allergens: u.allergens, city: u.city, budget: u.budget });
    }
  });

  it('running again restores a changed profile and empties the cart', async () => {
    await seedDemoUsers(PASSWORD);
    const agent = request.agent(app);
    await agent.post('/api/auth/login').send({ email: 'veg.demo@twiggy.app', password: PASSWORD }).expect(200);
    await agent.post('/api/cart/items').send({ dish_id: 'D0001' }).expect(200);
    await agent
      .put('/api/me')
      .send({ name: 'Changed', city: 'Pune', area: 'Kothrud', address: 'x', diet: 'nonveg', allergens: [], budget: 900 })
      .expect(200);

    await seedDemoUsers(PASSWORD);
    const me = await agent.get('/api/me').expect(200);
    expect(me.body.user).toMatchObject({ city: 'Bengaluru', diet: 'veg', allergens: ['peanut'], budget: 500 });
    expect((await agent.get('/api/cart').expect(200)).body.items).toEqual([]);
  });
});
