import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { getCatalog } from '../src/commerce/catalog';
import { editDistance, interpretQuery } from '../src/commerce/query';
import { app, bearer, evalToken } from './helpers';

describe('editDistance', () => {
  it('counts insertions, deletions, substitutions and swaps', () => {
    expect(editDistance('paneer', 'paneer')).toBe(0);
    expect(editDistance('paner', 'paneer')).toBe(1);
    expect(editDistance('panner', 'paneer')).toBe(1);
    expect(editDistance('panere', 'paneer')).toBe(1); // adjacent swap
    expect(editDistance('biriyani', 'biryani')).toBe(1);
    expect(editDistance('abc', 'xyz123', 2)).toBe(3); // stops early above the cap
  });
});

describe('interpretQuery (typo-tolerant matching)', () => {
  const words = async (q: string) => interpretQuery(q, await getCatalog());

  it.each([
    ['paner', 'paneer'],
    ['panner', 'paneer'],
    ['PANEER', 'paneer'],
    ['biriyani', 'biryani'],
    ['briyani', 'biryani'],
    ['dosai', 'dosa'],
    ['idly', 'idli'],
    ['manchurain', 'manchurian'],
    ['noodle', 'noodles'],
    ['biry', 'biryani'],
  ])('"%s" -> "%s"', async (input, expected) => {
    const { tokens } = await words(input);
    expect(tokens).toEqual([expected]);
  });

  it('maps Hindi and regional words to menu words', async () => {
    expect((await words('murgh tikka')).tokens).toEqual(['chicken', 'tikka']);
    expect((await words('jhinga')).tokens).toEqual(['prawn']);
    expect((await words('chawal')).tokens).toEqual(['rice']);
  });

  it('ignores filler words instead of mis-correcting them', async () => {
    const { tokens, interpretation } = await words('something spicy paneer for lunch');
    expect(tokens).toEqual(['paneer']);
    expect(interpretation?.ignored).toEqual(['something', 'spicy', 'for', 'lunch']);
  });

  it('reports every correction so the AI can tell the user', async () => {
    const { interpretation } = await words('paner biriyani');
    expect(interpretation).toEqual({
      original: 'paner biriyani',
      used: 'paneer biryani',
      corrections: [
        { from: 'paner', to: 'paneer' },
        { from: 'biriyani', to: 'biryani' },
      ],
      ignored: [],
    });
  });

  it('keeps unknown words, so food we do not sell honestly finds nothing', async () => {
    expect((await words('pizza')).tokens).toEqual(['pizza']);
    expect((await words('sushi')).tokens).toEqual(['sushi']);
  });
});

describe('search and menu with typos', () => {
  let token: string;
  beforeAll(async () => {
    token = await evalToken({ diet: 'veg', allergens: [], city: 'Bengaluru' });
  });

  it('"paner" finds the same restaurants as "paneer"', async () => {
    const right = await request(app).get('/api/restaurants').query({ query: 'paneer', limit: 50 }).set(bearer(token)).expect(200);
    const typo = await request(app).get('/api/restaurants').query({ query: 'paner', limit: 50 }).set(bearer(token)).expect(200);
    expect(typo.body.total_matches).toBeGreaterThan(0);
    expect(typo.body.results.map((r: { id: string }) => r.id)).toEqual(right.body.results.map((r: { id: string }) => r.id));
    expect(typo.body.query_interpretation.corrections).toEqual([{ from: 'paner', to: 'paneer' }]);
  });

  it('a menu search corrects typos too', async () => {
    const res = await request(app).get('/api/restaurants/R001/menu').query({ query: 'dosai' }).set(bearer(token)).expect(200);
    expect(res.body.dishes.length).toBeGreaterThan(0);
    expect(res.body.dishes.every((d: { name: string }) => /dosa/i.test(d.name))).toBe(true);
  });

  it('food that is not on any menu returns no matches', async () => {
    const res = await request(app).get('/api/restaurants').query({ query: 'pizza' }).set(bearer(token)).expect(200);
    expect(res.body.total_matches).toBe(0);
  });

  it('typo correction never bypasses safety: a veg user searching "chiken" gets no chicken', async () => {
    const res = await request(app).get('/api/restaurants').query({ query: 'chiken', limit: 50 }).set(bearer(token)).expect(200);
    expect(res.body.query_interpretation.used).toBe('chicken');
    expect(res.body.total_matches).toBe(0);
  });
});
