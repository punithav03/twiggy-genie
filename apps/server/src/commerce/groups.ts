import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ALLERGEN_LABELS, DIET_LABELS, type Allergen, type Diet } from '@twiggy/shared';
import { db } from '../db/client';
import { groupItems, groupOrders, restaurants, users } from '../db/schema';
import { clock } from '../lib/clock';
import { shortId } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { addToCart, buildCartView, updateCartItem } from './cart';
import { getCatalog } from './catalog';
import { getMenu, type MenuResult } from './search';
import { shopperFromUser, type Shopper } from './shopper';

/**
 * Group orders (bonus): the host shares a link; friends open it without an account, pick a name
 * and add dishes. Every addition goes into the host's own cart through addToCart, so the host's
 * diet, allergies, the one-restaurant rule, closed restaurants and the preview + "yes" flow all
 * still apply. group_items only records who added what. Placing the order closes the group.
 */

const GROUP_HOURS = 3;
const MAX_GROUP_ITEMS = 40;

export const GuestAddInput = z.object({
  guest_id: z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9-]+$/),
  name: z.string().trim().min(1, 'Tell the host who you are.').max(30),
  dish_id: z.string().trim().toUpperCase(),
  quantity: z.coerce.number().int().min(1).max(5).default(1),
});

export interface GroupItemView { id: number; name: string; dish_id: string; dish: string; quantity: number; price: number; mine?: boolean }
export interface GroupView {
  code: string;
  host: string;
  restaurant: { id: string; name: string; cuisine: string };
  /** What every dish must respect: the host's diet and allergies. */
  rules: string;
  open: boolean;
  expires_at: string;
  items: GroupItemView[];
}

async function hostOf(code: string) {
  const [row] = await db
    .select({ g: groupOrders, u: users, r: restaurants })
    .from(groupOrders)
    .innerJoin(users, eq(users.id, groupOrders.hostUserId))
    .innerJoin(restaurants, eq(restaurants.id, groupOrders.restaurantId))
    .where(eq(groupOrders.code, code.toUpperCase()));
  if (!row) throw new AppError('NOT_FOUND', 'This group order link is not valid.');
  return row;
}

const isOpen = (g: { closedAt: Date | null; expiresAt: Date }) => !g.closedAt && g.expiresAt > clock.now();

function rulesText(diet: string, allergens: readonly string[]): string {
  const a = allergens.map((x) => ALLERGEN_LABELS[x as Allergen]?.toLowerCase() ?? x);
  return `${DIET_LABELS[diet as Diet] ?? diet}${a.length ? `, no ${a.join(', ')}` : ''}`;
}

async function view(code: string, guestId?: string): Promise<GroupView> {
  const { g, u, r } = await hostOf(code);
  const catalog = await getCatalog();
  const rows = await db.select().from(groupItems).where(eq(groupItems.code, g.code)).orderBy(groupItems.addedAt);
  return {
    code: g.code,
    host: u.name.split(' ')[0] ?? u.name,
    restaurant: { id: r.id, name: r.name, cuisine: r.cuisine },
    rules: rulesText(u.diet, u.allergens),
    open: isOpen(g),
    expires_at: g.expiresAt.toISOString(),
    items: rows.map((i) => {
      const d = catalog.dishes.get(i.dishId);
      return { id: i.id, name: i.guestName, dish_id: i.dishId, dish: d?.name ?? i.dishId, quantity: i.quantity, price: d?.price ?? 0, ...(guestId ? { mine: i.guestId === guestId } : {}) };
    }),
  };
}

/** Host: start a group order for the restaurant in the cart (or the one given). One open group at a time. */
export async function createGroup(host: Shopper, input: { restaurant_id?: string } = {}): Promise<GroupView> {
  const cart = await buildCartView(host);
  const asked = typeof input.restaurant_id === 'string' ? input.restaurant_id.trim() : '';
  const restaurantId = (asked || cart.restaurant?.id || '').toUpperCase();
  if (!restaurantId) throw new AppError('VALIDATION_ERROR', 'Add a dish or open a restaurant first, so friends know where you are ordering from.');
  if (cart.restaurant && cart.restaurant.id !== restaurantId) {
    throw new AppError('DIFFERENT_RESTAURANT', `Your cart has dishes from ${cart.restaurant.name}. Start the group from that restaurant, or clear the cart first.`);
  }
  const catalog = await getCatalog();
  const r = catalog.restaurants.get(restaurantId);
  if (!r) throw new AppError('NOT_FOUND', `No restaurant ${restaurantId}.`);
  if (!r.isOpen) throw new AppError('RESTAURANT_CLOSED', `${r.name} is closed right now, so it can't take a group order.`);
  const now = clock.now();
  await db.update(groupOrders).set({ closedAt: now }).where(and(eq(groupOrders.hostUserId, host.userId), isNull(groupOrders.closedAt)));
  const code = shortId('G', 6).replace('-', '');
  await db.insert(groupOrders).values({ code, hostUserId: host.userId, restaurantId, expiresAt: new Date(now.getTime() + GROUP_HOURS * 3600_000) });
  return view(code);
}

/** Host: the open group, if any. */
export async function activeGroup(host: Shopper): Promise<GroupView | null> {
  const [g] = await db
    .select()
    .from(groupOrders)
    .where(and(eq(groupOrders.hostUserId, host.userId), isNull(groupOrders.closedAt), gt(groupOrders.expiresAt, clock.now())))
    .orderBy(desc(groupOrders.createdAt))
    .limit(1);
  return g ? view(g.code) : null;
}

/** Host: end the group (also done automatically when the order is placed). Friends' dishes stay in the cart. */
export async function closeGroups(hostUserId: string): Promise<void> {
  await db.update(groupOrders).set({ closedAt: clock.now() }).where(and(eq(groupOrders.hostUserId, hostUserId), isNull(groupOrders.closedAt)));
}

// ---------------------------------------------------------------- guests (no account)

export async function guestView(code: string, guestId?: string): Promise<GroupView> {
  return view(code, guestId);
}

/** The group restaurant's menu, already filtered by the host's diet and allergies. */
export async function guestMenu(code: string): Promise<MenuResult> {
  const { g, u } = await hostOf(code);
  return getMenu(shopperFromUser(u), { restaurant_id: g.restaurantId });
}

export async function guestAdd(code: string, input: unknown): Promise<GroupView> {
  const { guest_id, name, dish_id, quantity } = GuestAddInput.parse(input);
  const { g, u } = await hostOf(code);
  if (!isOpen(g)) throw new AppError('FORBIDDEN', `This group order is closed. Ask ${u.name.split(' ')[0]} for a new link.`);
  const catalog = await getCatalog();
  const dish = catalog.dishes.get(dish_id);
  if (!dish || dish.restaurantId !== g.restaurantId) throw new AppError('VALIDATION_ERROR', 'That dish is not on this group order\'s menu.');
  const [totals] = await db.select({ count: sql<number>`coalesce(sum(${groupItems.quantity}), 0)::int` }).from(groupItems).where(eq(groupItems.code, g.code));
  if ((totals?.count ?? 0) + quantity > MAX_GROUP_ITEMS) throw new AppError('OVER_LIMIT', `A group order can have up to ${MAX_GROUP_ITEMS} dishes.`);
  // Into the host's cart, through every normal check (diet, allergens, one restaurant, closed).
  // addToCart sets a dish's quantity, so add this guest's amount to what is already there.
  const host = shopperFromUser(u);
  const already = (await buildCartView(host)).items.find((i) => i.dish_id === dish_id)?.quantity ?? 0;
  if (already + quantity > 20) throw new AppError('OVER_LIMIT', 'The cart can hold up to 20 of one dish.');
  await addToCart(host, { dish_id, quantity: already + quantity });
  await db.insert(groupItems).values({ code: g.code, guestId: guest_id, guestName: name, dishId: dish_id, quantity });
  return view(g.code, guest_id);
}

/** A guest removes one of their own additions. */
export async function guestRemove(code: string, guestId: string, itemId: number): Promise<GroupView> {
  const { g, u } = await hostOf(code);
  if (!isOpen(g)) throw new AppError('FORBIDDEN', 'This group order is closed.');
  const [item] = await db.select().from(groupItems).where(and(eq(groupItems.id, itemId), eq(groupItems.code, g.code)));
  if (!item || item.guestId !== guestId) throw new AppError('NOT_FOUND', 'You can only remove dishes you added.');
  const host = shopperFromUser(u);
  const cart = await buildCartView(host);
  const inCart = cart.items.find((i) => i.dish_id === item.dishId)?.quantity ?? 0;
  if (inCart > 0) await updateCartItem(host, { dish_id: item.dishId, quantity: Math.max(0, inCart - item.quantity) });
  await db.delete(groupItems).where(eq(groupItems.id, item.id));
  return view(g.code, guestId);
}
