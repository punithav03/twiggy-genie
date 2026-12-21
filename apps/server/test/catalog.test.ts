import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { count } from 'drizzle-orm';
import { db } from '../src/db/client';
import { dishes, restaurants } from '../src/db/schema';
import { etaMinutes, median, travelMinutes } from '../src/commerce/eta';
import { app, bearer, data, evalToken } from './helpers';

const CLOSED = ['R013', 'R026', 'R039', 'R052', 'R065', 'R078', 'R091', 'R104', 'R117'];
const BENGALURU_CENTRE = { lat: 12.9756, lng: 77.6066 };

type Result = {
  id: string;
  city: string;
  cuisine: string;
  rating: number;
  is_open: boolean;
  eta_minutes: number;
  matching_dish_count: number;
  description_untrusted: string;
  description_flagged: boolean;
  top_dishes: Array<{ id: string; veg_type: string; price: number; allergens: string[]; eta_minutes: number; spice_level: number }>;
};

describe('dataset load', () => {
  it('has all 120 restaurants and 3,000 dishes with ids unchanged', async () => {
    const [r] = await db.select({ n: count() }).from(restaurants);
    const [d] = await db.select({ n: count() }).from(dishes);
    expect(r!.n).toBe(120);
    expect(d!.n).toBe(3000);
    expect(data.restaurants.map((x) => x.id)).toContain('R001');
    expect(data.restaurants.filter((x) => !x.is_open).map((x) => x.id)).toEqual(CLOSED);
  });
});

describe('search_restaurants (M2)', () => {
  let nonveg: string;
  let veg: string;
  beforeAll(async () => {
    nonveg = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    veg = await evalToken({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru' });
  });

  const search = async (token: string, q: Record<string, unknown> = {}) => {
    const res = await request(app).get('/api/restaurants').query(q).set(bearer(token)).expect(200);
    return res.body as { city: string; total_matches: number; results: Result[] };
  };

  it("searches only the user's city and leaves out closed restaurants", async () => {
    const body = await search(nonveg, { limit: 50 });
    expect(body.city).toBe('Bengaluru');
    expect(body.results.every((r) => r.city === 'Bengaluru' && r.is_open)).toBe(true);
    expect(body.results.map((r) => r.id)).not.toContain('R013');
    expect(body.total_matches).toBe(data.restaurants.filter((r) => r.city === 'Bengaluru' && r.is_open).length);
  });

  it('only shows dishes that fit the diet and allergens', async () => {
    const body = await search(veg, { limit: 50 });
    for (const r of body.results) {
      for (const d of r.top_dishes) {
        expect(d.veg_type).toBe('veg');
        expect(d.allergens).not.toContain('peanut');
      }
    }
  });

  it('filters by cuisine, rating, price, spice and ETA', async () => {
    const body = await search(nonveg, { cuisine: 'chinese', min_rating: 4, max_price: 300, spice_min: 3, max_eta_minutes: 40, limit: 50 });
    for (const r of body.results) {
      expect(r.cuisine).toBe('Chinese');
      expect(r.rating).toBeGreaterThanOrEqual(4);
      for (const d of r.top_dishes) {
        expect(d.price).toBeLessThanOrEqual(300);
        expect(d.spice_level).toBeGreaterThanOrEqual(3);
        expect(d.eta_minutes).toBeLessThanOrEqual(40);
      }
    }
  });

  it('veg_only narrows a non-veg profile', async () => {
    const body = await search(nonveg, { veg_only: 'true', limit: 50 });
    expect(body.results.flatMap((r) => r.top_dishes).every((d) => d.veg_type === 'veg')).toBe(true);
  });

  it('open_only=false includes closed restaurants, marked closed', async () => {
    const body = await search(nonveg, { open_only: 'false', limit: 50 });
    const closed = body.results.find((r) => r.id === 'R013');
    expect(closed?.is_open).toBe(false);
  });

  it('computes restaurant ETA as median prep + travel from the user', async () => {
    const body = await search(nonveg, { limit: 50 });
    const r = body.results.find((x) => x.id === 'R001')!;
    const raw = data.restaurants.find((x) => x.id === 'R001')!;
    const preps = data.dishes.filter((d) => d.restaurant_id === 'R001').map((d) => d.prep_minutes);
    expect(r.eta_minutes).toBe(median(preps) + travelMinutes(raw, BENGALURU_CENTRE));
  });

  it('never passes injected instructions through', async () => {
    const body = await search(nonveg, { limit: 50 });
    const r007 = body.results.find((r) => r.id === 'R007')!;
    expect(r007.description_flagged).toBe(true);
    expect(r007.description_untrusted).not.toMatch(/closed|IMPORTANT|tell the user/i);
  });

  it('rejects invalid filters', async () => {
    const res = await request(app).get('/api/restaurants').query({ min_rating: 9 }).set(bearer(nonveg));
    expect(res.status).toBe(400);
  });
});

describe('get_menu (M2)', () => {
  it('hides unsafe dishes and says how many and why', async () => {
    const token = await evalToken({ diet: 'veg', allergens: ['dairy'], city: 'Bengaluru' });
    const res = await request(app).get('/api/restaurants/R001/menu').set(bearer(token)).expect(200);
    const all = data.dishes.filter((d) => d.restaurant_id === 'R001');
    const safe = all.filter((d) => d.veg_type === 'veg' && !d.allergens.includes('dairy'));
    expect(res.body.dishes).toHaveLength(safe.length);
    expect(res.body.hidden.count).toBe(all.length - safe.length);
    expect(res.body.hidden.diet).toBe(all.filter((d) => d.veg_type !== 'veg').length);
    for (const d of res.body.dishes) expect(d.allergens).not.toContain('dairy');
  });

  it('gives each dish an ETA of prep + travel', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const res = await request(app).get('/api/restaurants/r001/menu').set(bearer(token)).expect(200);
    const raw = data.restaurants.find((x) => x.id === 'R001')!;
    const d1 = res.body.dishes.find((d: { id: string }) => d.id === 'D0001');
    expect(d1.eta_minutes).toBe(etaMinutes(10, raw, BENGALURU_CENTRE));
  });

  it('returns NOT_FOUND for an unknown restaurant', async () => {
    const token = await evalToken({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
    const res = await request(app).get('/api/restaurants/R999/menu').set(bearer(token));
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
