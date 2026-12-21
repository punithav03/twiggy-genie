import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app';
import { DATA_DIR } from '../src/db/seed';

export const app = createApp();

export interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  is_open: boolean;
}
export interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

/** The raw dataset, read straight from data/ so tests check against the source. */
export const data = {
  restaurants: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'restaurants.json'), 'utf8')) as RawRestaurant[],
  dishes: JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'dishes.json'), 'utf8')) as RawDish[],
};

const restaurantById = new Map(data.restaurants.map((r) => [r.id, r]));
export const restaurantOf = (d: RawDish) => restaurantById.get(d.restaurant_id)!;

/** First dish matching a predicate, in an open restaurant unless stated otherwise. */
export function findDish(pred: (d: RawDish, r: RawRestaurant) => boolean, opts: { open?: boolean } = {}): RawDish {
  const wantOpen = opts.open ?? true;
  const d = data.dishes.find((x) => restaurantOf(x).is_open === wantOpen && pred(x, restaurantOf(x)));
  if (!d) throw new Error('No dish in the dataset matches the test predicate.');
  return d;
}

let counter = 0;
const uniqueEmail = () => `user${Date.now()}${++counter}@example.com`;

export interface ProfileOverrides {
  city?: string;
  area?: string;
  diet?: string;
  allergens?: string[];
  budget?: number;
}

/** Signs up a fresh user and returns a supertest agent that keeps the session cookie. */
export async function signUp(overrides: ProfileOverrides = {}) {
  const agent = request.agent(app);
  const body = {
    name: 'Asha Test',
    email: uniqueEmail(),
    password: 'correct horse battery',
    city: 'Bengaluru',
    area: 'Koramangala',
    address: '12 Test Street',
    diet: 'nonveg',
    allergens: [],
    budget: 500,
    ...overrides,
  };
  const res = await agent.post('/api/auth/signup').send(body);
  if (res.status !== 201) throw new Error(`Sign-up failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, user: res.body.user as { id: string; email: string }, password: body.password };
}

/** Creates a user through the eval contract and returns its bearer token. */
export async function evalToken(profile: Record<string, unknown>): Promise<string> {
  const res = await request(app).post('/api/eval/token').send(profile);
  if (res.status !== 201) throw new Error(`Eval token failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.token as string;
}

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
