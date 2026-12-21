import { asc } from 'drizzle-orm';
import { db } from '../db/client';
import { dishes, restaurants, type Dish, type Restaurant } from '../db/schema';

/**
 * The catalogue is static (loaded from the dataset), so it is read once and
 * kept in memory: 120 restaurants and 3,000 dishes are a few hundred KB.
 * All safety filtering runs in code on top of this, in one place.
 */
export interface Catalog {
  restaurants: Map<string, Restaurant>;
  dishes: Map<string, Dish>;
  dishesByRestaurant: Map<string, Dish[]>;
}

let cache: Promise<Catalog> | undefined;

async function load(): Promise<Catalog> {
  const [rRows, dRows] = await Promise.all([
    db.select().from(restaurants).orderBy(asc(restaurants.id)),
    db.select().from(dishes).orderBy(asc(dishes.id)),
  ]);
  const byRestaurant = new Map<string, Dish[]>();
  for (const d of dRows) {
    const list = byRestaurant.get(d.restaurantId) ?? [];
    list.push(d);
    byRestaurant.set(d.restaurantId, list);
  }
  return {
    restaurants: new Map(rRows.map((r) => [r.id, r])),
    dishes: new Map(dRows.map((d) => [d.id, d])),
    dishesByRestaurant: byRestaurant,
  };
}

export function getCatalog(): Promise<Catalog> {
  cache ??= load().catch((err) => {
    cache = undefined;
    throw err;
  });
  return cache;
}

/** For tests and re-seeding. */
export function resetCatalogCache(): void {
  cache = undefined;
}
