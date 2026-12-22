import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq, inArray } from 'drizzle-orm';
import { AREAS, type Allergen, type City, type Diet } from '@twiggy/shared';
import { hashPassword } from '../auth/password';
import { db, pool } from './client';
import { cartItems, carts, orders, users } from './schema';

/**
 * Demo accounts for reviewers (README "Test logins").
 * The password comes from DEMO_PASSWORD, never from code. Running this again
 * resets the three accounts: profile restored, cart emptied, orders kept.
 */

interface DemoUser {
  email: string;
  name: string;
  city: City;
  area: string;
  address: string;
  diet: Diet;
  allergens: Allergen[];
  budget: number;
}

export const DEMO_USERS: readonly DemoUser[] = [
  {
    email: 'veg.demo@twiggy.app',
    name: 'Asha (demo)',
    city: 'Bengaluru',
    area: 'Koramangala',
    address: '4th Block, Koramangala',
    diet: 'veg',
    allergens: ['peanut'],
    budget: 500,
  },
  {
    email: 'jain.demo@twiggy.app',
    name: 'Ravi (demo)',
    city: 'Mumbai',
    area: 'Bandra West',
    address: 'Hill Road, Bandra West',
    diet: 'jain',
    allergens: ['gluten'],
    budget: 400,
  },
  {
    email: 'nonveg.demo@twiggy.app',
    name: 'Karthik (demo)',
    city: 'Chennai',
    area: 'T. Nagar',
    address: 'Usman Road, T. Nagar',
    diet: 'nonveg',
    allergens: ['shellfish'],
    budget: 800,
  },
];

export async function seedDemoUsers(password: string): Promise<number> {
  const passwordHash = await hashPassword(password);
  for (const u of DEMO_USERS) {
    const area = AREAS[u.city].find((a) => a.name === u.area)!;
    const profile = {
      passwordHash,
      name: u.name,
      city: u.city,
      area: u.area,
      address: `${u.address}, ${u.city}`,
      lat: area.lat,
      lng: area.lng,
      diet: u.diet,
      allergens: u.allergens,
      budget: u.budget,
    };
    await db
      .insert(users)
      .values({ email: u.email, ...profile })
      .onConflictDoUpdate({ target: users.email, set: profile });
  }
  // Reset carts so every reviewer starts clean.
  const ids = (await db.select({ id: users.id }).from(users).where(inArray(users.email, DEMO_USERS.map((u) => u.email)))).map((r) => r.id);
  if (ids.length) {
    await db.delete(cartItems).where(inArray(cartItems.userId, ids));
    await db.update(carts).set({ restaurantId: null }).where(inArray(carts.userId, ids));
  }
  return DEMO_USERS.length;
}

/** Number of orders across demo users (for logs). */
export async function demoOrderCount(): Promise<number> {
  const rows = await db
    .select({ id: orders.id })
    .from(orders)
    .innerJoin(users, eq(users.id, orders.userId))
    .where(inArray(users.email, DEMO_USERS.map((u) => u.email)));
  return rows.length;
}

// Run directly: `npm run seed:demo` (needs DEMO_PASSWORD)
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const password = process.env.DEMO_PASSWORD;
  if (!password || password.length < 8) {
    console.log('DEMO_PASSWORD not set (or shorter than 8 characters): skipping demo accounts.');
    await pool.end();
  } else {
    seedDemoUsers(password)
      .then((n) => console.log(`Demo accounts ready: ${n}.`))
      .catch((err) => {
        console.error(err);
        process.exitCode = 1;
      })
      .finally(() => pool.end());
  }
}
