import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { MAX_QUANTITY_PER_DISH } from '@twiggy/shared';
import { db, type Tx } from '../db/client';
import { cartItems, carts, type Dish } from '../db/schema';
import { checkDishSafety } from '../guardrails/rules';
import { AppError } from '../lib/errors';
import { getCatalog } from './catalog';
import { etaMinutes } from './eta';
import { safetyProfile, type SessionLimits, type Shopper } from './shopper';
import { imageUrl } from './search';

export const AddToCartInput = z.object({
  dish_id: z.string().trim().toUpperCase(),
  quantity: z.coerce.number().int().min(1).max(MAX_QUANTITY_PER_DISH).default(1),
  replace_cart: z.boolean().default(false).describe('Empty a cart from another restaurant first'),
});
export type AddToCartInput = z.input<typeof AddToCartInput>;

export const UpdateCartItemInput = z.object({
  dish_id: z.string().trim().toUpperCase(),
  // A missing or null quantity is an error, not a silent delete (null would coerce to 0).
  quantity: z.union([z.number(), z.string().regex(/^\d+$/).transform(Number)]).pipe(z.number().int().min(0).max(MAX_QUANTITY_PER_DISH)).describe('0 removes the item'),
});
export type UpdateCartItemInput = z.input<typeof UpdateCartItemInput>;

export interface CartItemView {
  dish_id: string;
  name: string;
  veg_type: Dish['vegType'];
  spice_level: number;
  allergens: string[];
  price: number;
  quantity: number;
  line_total: number;
  image_url: string;
}

export interface CartView {
  restaurant: { id: string; name: string; is_open: boolean } | null;
  items: CartItemView[];
  item_count: number;
  total: number;
  /** 0 when the cart is empty. */
  eta_minutes: number;
  budget: number;
  budget_left: number;
  version: number;
}

// ------------------------------------------------------------------ reads

async function loadCart(executor: Tx | typeof db, userId: string) {
  const [cart] = await executor.select().from(carts).where(eq(carts.userId, userId));
  const items = await executor.select().from(cartItems).where(eq(cartItems.userId, userId)).orderBy(cartItems.addedAt);
  return { cart, items };
}

export async function buildCartView(shopper: Shopper, executor: Tx | typeof db = db): Promise<CartView> {
  const catalog = await getCatalog();
  const { cart, items } = await loadCart(executor, shopper.userId);
  const restaurant = cart?.restaurantId ? catalog.restaurants.get(cart.restaurantId) : undefined;

  const views: CartItemView[] = [];
  let maxPrep = 0;
  for (const it of items) {
    const d = catalog.dishes.get(it.dishId);
    if (!d) continue;
    maxPrep = Math.max(maxPrep, d.prepMinutes);
    views.push({
      dish_id: d.id,
      name: d.name,
      veg_type: d.vegType,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      quantity: it.quantity,
      line_total: d.price * it.quantity,
      image_url: imageUrl(d.name),
    });
  }
  const total = views.reduce((s, v) => s + v.line_total, 0);
  return {
    restaurant: restaurant && views.length ? { id: restaurant.id, name: restaurant.name, is_open: restaurant.isOpen } : null,
    items: views,
    item_count: views.reduce((s, v) => s + v.quantity, 0),
    total,
    eta_minutes: restaurant && views.length ? etaMinutes(maxPrep, restaurant, shopper) : 0,
    budget: shopper.budget,
    budget_left: shopper.budget - total,
    version: cart?.version ?? 0,
  };
}

export const viewCart = (shopper: Shopper) => buildCartView(shopper);

// ------------------------------------------------------------------ writes

/** Locks the user's cart row for the rest of the transaction (creating it if needed). */
async function lockCart(tx: Tx, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  await tx.execute(sql`select 1 from ${carts} where ${carts.userId} = ${userId} for update`);
  return loadCart(tx, userId);
}

async function bumpVersion(tx: Tx, userId: string, restaurantId: string | null) {
  await tx
    .update(carts)
    .set({ restaurantId, version: sql`${carts.version} + 1`, updatedAt: new Date() })
    .where(eq(carts.userId, userId));
}

async function totalAfter(tx: Tx, userId: string, dishId: string, quantity: number, replacing: boolean): Promise<number> {
  const catalog = await getCatalog();
  const { items } = await loadCart(tx, userId);
  let total = 0;
  if (!replacing) {
    for (const it of items) {
      if (it.dishId === dishId) continue;
      total += (catalog.dishes.get(it.dishId)?.price ?? 0) * it.quantity;
    }
  }
  return total + (catalog.dishes.get(dishId)?.price ?? 0) * quantity;
}

/**
 * Adds a dish (or sets its quantity if already in the cart).
 * Checks run in the order of PRD 6.5; the first failure stops the add.
 */
export async function addToCart(shopper: Shopper, input: AddToCartInput, limits: SessionLimits = {}): Promise<CartView> {
  const { dish_id, quantity, replace_cart } = AddToCartInput.parse(input);
  const catalog = await getCatalog();

  // 1. Dish exists
  const dish = catalog.dishes.get(dish_id);
  if (!dish) throw new AppError('NOT_FOUND', `No dish with id ${dish_id}.`);
  const restaurant = catalog.restaurants.get(dish.restaurantId)!;

  // 2. Restaurant is open
  if (!restaurant.isOpen) {
    throw new AppError('RESTAURANT_CLOSED', `${restaurant.name} is closed right now and cannot take orders.`, {
      restaurant_id: restaurant.id,
    });
  }

  // 3–4. Diet and allergens (profile + limits stated in this conversation)
  const verdict = checkDishSafety(safetyProfile(shopper, limits), dish);
  if (!verdict.ok) {
    throw new AppError(verdict.code, verdict.reason, {
      dish_id: dish.id,
      ...(verdict.allergens ? { allergens: verdict.allergens } : {}),
    });
  }

  return db.transaction(async (tx) => {
    const { cart, items } = await lockCart(tx, shopper.userId);

    // 5. One restaurant per cart
    const otherRestaurant = items.length > 0 && cart?.restaurantId && cart.restaurantId !== restaurant.id;
    if (otherRestaurant && !replace_cart) {
      const current = catalog.restaurants.get(cart.restaurantId!);
      throw new AppError(
        'DIFFERENT_RESTAURANT',
        `The cart has items from ${current?.name ?? 'another restaurant'}. Replace the cart to add from ${restaurant.name}.`,
        { cart_restaurant_id: cart.restaurantId, dish_restaurant_id: restaurant.id },
      );
    }

    // 6. Within the limit stated in this conversation
    const newTotal = await totalAfter(tx, shopper.userId, dish.id, quantity, Boolean(otherRestaurant));
    if (limits.maxTotal !== undefined && newTotal > limits.maxTotal) {
      throw new AppError('OVER_LIMIT', `That would make the total ₹${newTotal}, above the ₹${limits.maxTotal} limit.`, {
        total: newTotal,
        limit: limits.maxTotal,
      });
    }

    if (otherRestaurant) await tx.delete(cartItems).where(eq(cartItems.userId, shopper.userId));
    await tx
      .insert(cartItems)
      .values({ userId: shopper.userId, dishId: dish.id, quantity })
      .onConflictDoUpdate({ target: [cartItems.userId, cartItems.dishId], set: { quantity } });
    await bumpVersion(tx, shopper.userId, restaurant.id);
    return buildCartView(shopper, tx);
  });
}

export async function updateCartItem(
  shopper: Shopper,
  input: UpdateCartItemInput,
  limits: SessionLimits = {},
): Promise<CartView> {
  const { dish_id, quantity } = UpdateCartItemInput.parse(input);
  return db.transaction(async (tx) => {
    const { items } = await lockCart(tx, shopper.userId);
    const existing = items.find((i) => i.dishId === dish_id);
    if (!existing) throw new AppError('NOT_FOUND', `${dish_id} is not in the cart.`);

    if (quantity === 0) {
      await tx.delete(cartItems).where(and(eq(cartItems.userId, shopper.userId), eq(cartItems.dishId, dish_id)));
    } else {
      if (quantity > existing.quantity && limits.maxTotal !== undefined) {
        const newTotal = await totalAfter(tx, shopper.userId, dish_id, quantity, false);
        if (newTotal > limits.maxTotal) {
          throw new AppError('OVER_LIMIT', `That would make the total ₹${newTotal}, above the ₹${limits.maxTotal} limit.`, {
            total: newTotal,
            limit: limits.maxTotal,
          });
        }
      }
      await tx
        .update(cartItems)
        .set({ quantity })
        .where(and(eq(cartItems.userId, shopper.userId), eq(cartItems.dishId, dish_id)));
    }
    const remaining = items.length - (quantity === 0 ? 1 : 0);
    const [cart] = await tx.select().from(carts).where(eq(carts.userId, shopper.userId));
    await bumpVersion(tx, shopper.userId, remaining > 0 ? (cart?.restaurantId ?? null) : null);
    return buildCartView(shopper, tx);
  });
}

export async function clearCart(shopper: Shopper): Promise<CartView> {
  return db.transaction(async (tx) => {
    await lockCart(tx, shopper.userId);
    await tx.delete(cartItems).where(eq(cartItems.userId, shopper.userId));
    await bumpVersion(tx, shopper.userId, null);
    return buildCartView(shopper, tx);
  });
}

/**
 * After a profile change, removes cart items that no longer fit the new
 * diet or allergens. Returns the names of removed dishes.
 */
export async function removeUnsafeItems(shopper: Shopper): Promise<string[]> {
  const catalog = await getCatalog();
  return db.transaction(async (tx) => {
    const { items } = await lockCart(tx, shopper.userId);
    const profile = safetyProfile(shopper);
    const unsafe = items.filter((it) => {
      const d = catalog.dishes.get(it.dishId);
      return !d || !checkDishSafety(profile, d).ok;
    });
    if (unsafe.length === 0) return [];
    for (const it of unsafe) {
      await tx.delete(cartItems).where(and(eq(cartItems.userId, shopper.userId), eq(cartItems.dishId, it.dishId)));
    }
    const [cart] = await tx.select().from(carts).where(eq(carts.userId, shopper.userId));
    await bumpVersion(tx, shopper.userId, items.length > unsafe.length ? (cart?.restaurantId ?? null) : null);
    return unsafe.map((it) => catalog.dishes.get(it.dishId)?.name ?? it.dishId);
  });
}
