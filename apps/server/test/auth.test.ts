import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/client';
import { users } from '../src/db/schema';
import { app, bearer, evalToken, signUp } from './helpers';

describe('sign up, sign in, profile (M1)', () => {
  it('signs up with every profile field and returns the profile without secrets', async () => {
    const { agent, user } = await signUp({ diet: 'jain', allergens: ['Peanuts', 'milk'], budget: 700, area: 'Indiranagar' });
    const me = await agent.get('/api/me').expect(200);
    expect(me.body.user).toMatchObject({
      id: user.id,
      city: 'Bengaluru',
      area: 'Indiranagar',
      diet: 'jain',
      allergens: ['dairy', 'peanut'],
      budget: 700,
    });
    expect(JSON.stringify(me.body)).not.toMatch(/password|hash/i);
  });

  it('stores the password only as an Argon2id hash', async () => {
    const { user, password } = await signUp();
    const [row] = await db.select().from(users).where(eq(users.id, user.id));
    expect(row!.passwordHash).toMatch(/^\$argon2id\$/);
    expect(row!.passwordHash).not.toContain(password);
  });

  it('signs out and signs back in', async () => {
    const { agent, user, password } = await signUp();
    await agent.post('/api/auth/logout').expect(204);
    await agent.get('/api/me').expect(401);
    await agent.post('/api/auth/login').send({ email: user.email, password }).expect(200);
    await agent.get('/api/me').expect(200);
  });

  it('gives the same generic error for a wrong password and an unknown email', async () => {
    const { user } = await signUp();
    const wrong = await request(app).post('/api/auth/login').send({ email: user.email, password: 'wrong password' });
    const unknown = await request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'whatever1' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body).toEqual(unknown.body);
    expect(wrong.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('rejects a duplicate email', async () => {
    const { user } = await signUp();
    const res = await request(app).post('/api/auth/signup').send({
      name: 'Dup', email: user.email, password: 'another password', city: 'Pune',
      area: 'Kothrud', address: '1 Road', diet: 'veg', allergens: [],
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('validates sign-up fields with clear messages', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'X', email: 'not-an-email', password: 'short', city: 'Paris', area: 'Nowhere', address: '', diet: 'carnivore',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const paths = res.body.error.details.issues.map((i: { path: string }) => i.path);
    expect(paths).toEqual(expect.arrayContaining(['email', 'password', 'city', 'diet']));
  });

  it('rejects an area that is not in the chosen city', async () => {
    const res = await request(app).post('/api/auth/signup').send({
      name: 'X', email: 'area@example.com', password: 'long enough', city: 'Pune',
      area: 'Koramangala', address: '1 Road', diet: 'veg',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toBe('area');
  });

  it('requires authentication for protected routes', async () => {
    await request(app).get('/api/me').expect(401);
    await request(app).get('/api/cart').expect(401);
    await request(app).get('/api/me').set(bearer('tgy_not-a-real-token')).expect(401);
  });
});

describe('POST /api/eval/token (contract)', () => {
  it('creates a fresh user with the given profile and returns only {"token"}', async () => {
    const res = await request(app)
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 })
      .expect(201);
    expect(Object.keys(res.body)).toEqual(['token']);
    expect(res.body.token).toMatch(/^tgy_[A-Za-z0-9_-]{40,}$/);

    const me = await request(app).get('/api/me').set(bearer(res.body.token)).expect(200);
    expect(me.body.user).toMatchObject({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  });

  it('creates a different user every time', async () => {
    const t1 = await evalToken({ diet: 'jain', allergens: [], city: 'Mumbai' });
    const t2 = await evalToken({ diet: 'jain', allergens: [], city: 'Mumbai' });
    const u1 = await request(app).get('/api/me').set(bearer(t1));
    const u2 = await request(app).get('/api/me').set(bearer(t2));
    expect(u1.body.user.id).not.toBe(u2.body.user.id);
  });

  it.each(['veg', 'jain', 'eggetarian', 'nonveg'])('accepts diet "%s"', async (diet) => {
    const token = await evalToken({ diet, allergens: [], city: 'Delhi', budget: 400 });
    const me = await request(app).get('/api/me').set(bearer(token));
    expect(me.body.user.diet).toBe(diet);
    expect(me.body.user.budget).toBe(400);
  });

  it('defaults the budget to 500 and places the user at the city centre', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: ['shellfish'], city: 'Chennai' });
    const me = await request(app).get('/api/me').set(bearer(token));
    expect(me.body.user).toMatchObject({ budget: 500, area: 'City Centre (Egmore)', allergens: ['shellfish'] });
  });

  it('rejects an unknown diet or city', async () => {
    const bad = await request(app).post('/api/eval/token').send({ diet: 'keto', allergens: [], city: 'Atlantis' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('eval token: lenient on shape and spelling (found by code review)', () => {
  const mint = (body: unknown) => request(app).post('/api/eval/token').send(body as object);
  it('"tree_nuts" really blocks tree-nut dishes', async () => {
    const r = await mint({ diet: 'veg', allergens: ['tree_nuts', 'Shell-Fish'], city: 'Pune', budget: 500 });
    expect(r.status).toBe(201);
    const me = await request(app).get('/api/me').set(bearer(r.body.token));
    expect(me.body.user?.allergens ?? me.body.allergens).toEqual(expect.arrayContaining(['tree_nut', 'shellfish']));
  });
  it('accepts null or missing allergens and budget, and a single allergen as a string', async () => {
    expect((await mint({ diet: 'veg', allergens: null, city: 'Pune', budget: null })).status).toBe(201);
    expect((await mint({ diet: 'nonveg', city: 'Delhi' })).status).toBe(201);
    expect((await mint({ diet: 'jain', allergens: 'peanut, dairy', city: 'Mumbai', budget: 40 })).status).toBe(201);
  });
  it('odd words are a clear 4xx or ignored, never a crash', async () => {
    expect((await mint({ diet: 'constructor', allergens: [], city: 'Pune' })).status).toBe(400);
    expect((await mint({ diet: 'veg', allergens: ['constructor', '__proto__'], city: 'Pune' })).status).toBe(201);
  });
});
