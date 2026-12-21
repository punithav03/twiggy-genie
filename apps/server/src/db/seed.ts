import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CITIES, VEG_TYPES } from '@twiggy/shared';
import { sanitizeUntrustedText } from '../guardrails/injection';
import { db, pool } from './client';
import { dishes, restaurants } from './schema';

export const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../data');

const RestaurantRow = z.object({
  id: z.string().regex(/^R\d{3}$/),
  name: z.string(),
  city: z.enum(CITIES),
  cuisine: z.string(),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number().int(),
});

const DishRow = z.object({
  id: z.string().regex(/^D\d{4}$/),
  restaurant_id: z.string(),
  name: z.string(),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

function readJson<T>(file: string, schema: z.ZodType<T>): T[] {
  const raw = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as unknown;
  return z.array(schema).parse(raw);
}

/** Loads the dataset. Idempotent: safe to run again; ids are never changed. */
export async function seedCatalog(): Promise<{ restaurants: number; dishes: number; flagged: string[] }> {
  const rRows = readJson('restaurants.json', RestaurantRow);
  const dRows = readJson('dishes.json', DishRow);
  const flagged: string[] = [];

  await db.transaction(async (tx) => {
    for (const r of rRows) {
      const { flagged: isFlagged } = sanitizeUntrustedText(r.description);
      if (isFlagged) flagged.push(r.id);
      const row = {
        id: r.id,
        name: r.name,
        city: r.city,
        cuisine: r.cuisine,
        description: r.description,
        descriptionFlagged: isFlagged,
        lat: r.lat,
        lng: r.lng,
        rating: r.rating,
        openHours: r.open_hours,
        isOpen: r.is_open,
        priceBand: r.price_band,
      };
      await tx.insert(restaurants).values(row).onConflictDoUpdate({ target: restaurants.id, set: row });
    }

    const BATCH = 500;
    for (let i = 0; i < dRows.length; i += BATCH) {
      const batch = dRows.slice(i, i + BATCH).map((d) => ({
        id: d.id,
        restaurantId: d.restaurant_id,
        name: d.name,
        vegType: d.veg_type,
        jainFriendly: d.jain_friendly,
        spiceLevel: d.spice_level,
        allergens: d.allergens,
        price: d.price,
        prepMinutes: d.prep_minutes,
        rating: d.rating,
      }));
      await tx
        .insert(dishes)
        .values(batch)
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            price: sql`excluded.price`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
          },
        });
    }
  });

  return { restaurants: rRows.length, dishes: dRows.length, flagged };
}

// Run directly: `npm run seed`
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  seedCatalog()
    .then((r) =>
      console.log(
        `Seeded ${r.restaurants} restaurants and ${r.dishes} dishes. ` +
          `Descriptions flagged as containing instructions: ${r.flagged.join(', ') || 'none'}.`,
      ),
    )
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
