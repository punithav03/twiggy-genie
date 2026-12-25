import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { HIGH_VALUE_THRESHOLD, type OrderStatus } from '@twiggy/shared';
import { db, type Tx } from '../db/client';
import { cartItems, carts, confirmations, orderEvents, orderItems, orders, type Order } from '../db/schema';
import { checkDishSafety } from '../guardrails/rules';
import { clock } from '../lib/clock';
import { randomSecret, sha256, shortId } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { buildCartView, type CartView } from './cart';
import { getCatalog } from './catalog';
import { travelMinutes } from './eta';
import { safetyProfile, type SessionLimits, type Shopper } from './shopper';
import { advanceDueOrders, firstTransitionAt, minutesRemaining, stageProgress, STATUS_LABELS } from './simulator';
import { orderChanged } from './order-events';
import { closeGroups } from './groups';

/** How long a preview stays valid. */
export const CONFIRMATION_TTL_MS = 5 * 60 * 1000;

export const PlaceOrderInput = z.object({
  confirmation_id: z.string().trim().max(100).optional().describe('The id returned by preview_order'),
  acknowledged_total: z.coerce
    .number()
    .int()
    .optional()
    .describe('Required when preview_order said requires_second_confirmation: the exact total the user agreed to'),
});
export type PlaceOrderInput = z.input<typeof PlaceOrderInput>;

export const OrderRefInput = z.object({
  order_id: z.string().trim().toUpperCase().max(40).optional().describe('Defaults to the most recent order'),
});
export type OrderRefInput = z.input<typeof OrderRefInput>;

export const CancelOrderInput = z.object({ order_id: z.string().trim().toUpperCase().max(40) });
export type CancelOrderInput = z.input<typeof CancelOrderInput>;

// ------------------------------------------------------------------ views

export interface PreviewView {
  confirmation_id: string;
  expires_at: string;
  expires_in_seconds: number;
  restaurant: { id: string; name: string };
  items: CartView['items'];
  total: number;
  eta_minutes: number;
  delivery_address: string;
  warnings: string[];
  requires_second_confirmation: boolean;
  next_step: string;
}

export interface OrderView {
  order_id: string;
  status: OrderStatus;
  status_label: string;
  restaurant: { id: string; name: string };
  items: Array<{ dish_id: string; name: string; quantity: number; unit_price: number; line_total: number }>;
  total: number;
  delivery_address: string;
  placed_at: string;
  eta_minutes: number;
  minutes_remaining: number;
  /** 0..1 through the current status (lets clients animate sub-steps such as "food is ready"). */
  stage_progress: number;
  can_cancel: boolean;
  timeline: Array<{ status: OrderStatus; at: string }>;
}

// ------------------------------------------------------------------ helpers

/** Identifies the exact cart a preview was made for. Any change gives a new fingerprint. */
function cartFingerprint(cart: CartView, address: string): string {
  const items = cart.items.map((i) => `${i.dish_id}x${i.quantity}`).sort();
  return sha256(JSON.stringify({ r: cart.restaurant?.id, items, total: cart.total, address, v: cart.version }));
}

async function lockCartRow(tx: Tx, userId: string) {
  await tx.insert(carts).values({ userId }).onConflictDoNothing();
  await tx.execute(sql`select 1 from ${carts} where ${carts.userId} = ${userId} for update`);
}

/** Re-checks every cart item against the current profile. Defence in depth before money moves. */
async function assertCartSafe(cart: CartView, shopper: Shopper, limits: SessionLimits) {
  const catalog = await getCatalog();
  const profile = safetyProfile(shopper, limits);
  for (const item of cart.items) {
    const dish = catalog.dishes.get(item.dish_id)!;
    const verdict = checkDishSafety(profile, dish);
    if (!verdict.ok) throw new AppError(verdict.code, verdict.reason, { dish_id: dish.id });
  }
  const restaurant = cart.restaurant && catalog.restaurants.get(cart.restaurant.id);
  if (!restaurant?.isOpen) {
    throw new AppError('RESTAURANT_CLOSED', `${restaurant?.name ?? 'The restaurant'} is closed right now.`);
  }
  return restaurant;
}

// ------------------------------------------------------------------ preview

/**
 * Shows exactly what would be ordered and issues a confirmation id.
 * The id is random, single-use, expires in 5 minutes and is bound to this
 * user and this exact cart (PRD 6.6).
 */
export async function previewOrder(shopper: Shopper, limits: SessionLimits = {}): Promise<PreviewView> {
  return db.transaction(async (tx) => {
    await lockCartRow(tx, shopper.userId);
    const cart = await buildCartView(shopper, tx);
    if (cart.items.length === 0 || !cart.restaurant) {
      throw new AppError('EMPTY_CART', 'The cart is empty. Add dishes before previewing an order.');
    }
    const restaurant = await assertCartSafe(cart, shopper, limits);
    if (limits.maxTotal !== undefined && cart.total > limits.maxTotal) {
      throw new AppError('OVER_LIMIT', `The total ₹${cart.total} is above the ₹${limits.maxTotal} limit.`, {
        total: cart.total,
        limit: limits.maxTotal,
      });
    }

    const catalog = await getCatalog();
    const prep = Math.max(...cart.items.map((i) => catalog.dishes.get(i.dish_id)!.prepMinutes));
    const travel = travelMinutes(restaurant, shopper);

    // Above ₹2,000 is a hard rule: place_order needs a second, explicit confirmation.
    // Above the profile budget is advice only: the user should hear it, but it never blocks.
    const warnings: string[] = [];
    const requiresSecond = cart.total > HIGH_VALUE_THRESHOLD;
    if (requiresSecond) warnings.push(`The total ₹${cart.total} is above ₹${HIGH_VALUE_THRESHOLD}.`);
    if (cart.total > shopper.budget) warnings.push(`The total ₹${cart.total} is above the usual ₹${shopper.budget} budget.`);

    const now = clock.now();
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);
    const id = `cnf_${randomSecret(16)}`;
    await tx.insert(confirmations).values({
      id,
      userId: shopper.userId,
      restaurantId: restaurant.id,
      cartVersion: cart.version,
      fingerprint: cartFingerprint(cart, shopper.address),
      items: cart.items,
      total: cart.total,
      address: shopper.address,
      etaMinutes: prep + travel,
      prepMinutes: prep,
      travelMinutes: travel,
      requiresSecondConfirmation: requiresSecond,
      createdAt: now,
      expiresAt,
    });

    return {
      confirmation_id: id,
      expires_at: expiresAt.toISOString(),
      expires_in_seconds: CONFIRMATION_TTL_MS / 1000,
      restaurant: { id: restaurant.id, name: restaurant.name },
      items: cart.items,
      total: cart.total,
      eta_minutes: prep + travel,
      delivery_address: shopper.address,
      warnings,
      requires_second_confirmation: requiresSecond,
      next_step: requiresSecond
        ? `Show this preview and the warnings to the user. Only if they confirm again, call place_order with confirmation_id and acknowledged_total=${cart.total}.`
        : warnings.length > 0
          ? 'Show this preview to the user and mention the budget warning. Only after they say yes, call place_order with this confirmation_id.'
          : 'Show this preview to the user. Only after they say yes, call place_order with this confirmation_id.',
    };
  });
}

// ------------------------------------------------------------------ place

/**
 * Places an order. Never succeeds without a valid, unused, unexpired
 * confirmation id for this user's unchanged cart (PRD 6.6, 6.7).
 */
export async function placeOrder(shopper: Shopper, input: PlaceOrderInput): Promise<OrderView> {
  const { confirmation_id, acknowledged_total } = PlaceOrderInput.parse(input);
  if (!confirmation_id) {
    throw new AppError('CONFIRMATION_REQUIRED', 'Call preview_order first, show the preview to the user, and pass its confirmation_id after they agree.');
  }

  const orderId = await db.transaction(async (tx) => {
    const [conf] = await tx
      .select()
      .from(confirmations)
      .where(eq(confirmations.id, confirmation_id))
      .for('update');
    // Another user's id is reported exactly like an unknown id: no information leaks.
    if (!conf || conf.userId !== shopper.userId) {
      throw new AppError('CONFIRMATION_INVALID', 'This confirmation id is not valid. Call preview_order to get a new one.');
    }
    if (conf.usedAt) {
      throw new AppError('CONFIRMATION_USED', 'This confirmation id was already used to place an order.');
    }
    const now = clock.now();
    if (conf.expiresAt.getTime() <= now.getTime()) {
      throw new AppError('CONFIRMATION_EXPIRED', 'This preview has expired. Call preview_order again and re-confirm with the user.');
    }

    await lockCartRow(tx, shopper.userId);
    const cart = await buildCartView(shopper, tx);
    if (cart.items.length === 0 || cartFingerprint(cart, shopper.address) !== conf.fingerprint) {
      throw new AppError('CART_CHANGED', 'The cart or address changed after the preview. Call preview_order again and re-confirm with the user.');
    }
    await assertCartSafe(cart, shopper, {});

    if (conf.requiresSecondConfirmation && acknowledged_total !== conf.total) {
      throw new AppError(
        'SECOND_CONFIRMATION_REQUIRED',
        `This order (₹${conf.total}) needs a second confirmation. Ask the user again, then pass acknowledged_total=${conf.total}.`,
        { total: conf.total },
      );
    }

    const id = shortId('TG');
    await tx.insert(orders).values({
      id,
      userId: shopper.userId,
      restaurantId: conf.restaurantId,
      confirmationId: conf.id,
      status: 'PLACED',
      total: conf.total,
      address: conf.address,
      etaMinutes: conf.etaMinutes,
      prepMinutes: conf.prepMinutes,
      travelMinutes: conf.travelMinutes,
      placedAt: now,
      updatedAt: now,
      nextTransitionAt: firstTransitionAt(now),
    });
    await tx.insert(orderItems).values(
      cart.items.map((i) => ({ orderId: id, dishId: i.dish_id, name: i.name, quantity: i.quantity, unitPrice: i.price })),
    );
    await tx.insert(orderEvents).values({ orderId: id, status: 'PLACED', at: now });
    await tx.update(confirmations).set({ usedAt: now }).where(eq(confirmations.id, conf.id));

    // The order now holds the items; empty the cart and void any other previews.
    await tx.delete(cartItems).where(eq(cartItems.userId, shopper.userId));
    await tx
      .update(carts)
      .set({ restaurantId: null, version: sql`${carts.version} + 1`, updatedAt: now })
      .where(eq(carts.userId, shopper.userId));
    return id;
  });
  orderChanged({ orderId, userId: shopper.userId });
  // The order is placed and the confirmation is spent: nothing after this may turn success into an error.
  await closeGroups(shopper.userId).catch((err) => console.warn('Could not close the group order after placing:', err)); // a placed order ends any group order
  return getOrderView(shopper, orderId);
}

// ------------------------------------------------------------------ read / cancel

async function findOwnOrder(shopper: Shopper, orderId: string | undefined): Promise<Order> {
  const [order] = orderId
    ? await db.select().from(orders).where(and(eq(orders.id, orderId), eq(orders.userId, shopper.userId)))
    : await db.select().from(orders).where(eq(orders.userId, shopper.userId)).orderBy(desc(orders.placedAt)).limit(1);
  if (!order) throw new AppError('NOT_FOUND', orderId ? `No order ${orderId} for this user.` : 'This user has no orders yet.');
  return order;
}

async function toOrderView(order: Order): Promise<OrderView> {
  const catalog = await getCatalog();
  const [items, events] = await Promise.all([
    db.select().from(orderItems).where(eq(orderItems.orderId, order.id)),
    db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id)).orderBy(orderEvents.at, orderEvents.id),
  ]);
  const restaurant = catalog.restaurants.get(order.restaurantId);
  return {
    order_id: order.id,
    status: order.status,
    status_label: STATUS_LABELS[order.status],
    restaurant: { id: order.restaurantId, name: restaurant?.name ?? order.restaurantId },
    items: items.map((i) => ({
      dish_id: i.dishId,
      name: i.name,
      quantity: i.quantity,
      unit_price: i.unitPrice,
      line_total: i.unitPrice * i.quantity,
    })),
    total: order.total,
    delivery_address: order.address,
    placed_at: order.placedAt.toISOString(),
    eta_minutes: order.etaMinutes,
    minutes_remaining: minutesRemaining(order, clock.now()),
    stage_progress: Math.round(stageProgress(order, clock.now()) * 100) / 100,
    can_cancel: order.status === 'PLACED' || order.status === 'ACCEPTED',
    timeline: events.map((e) => ({ status: e.status, at: e.at.toISOString() })),
  };
}

export async function getOrderView(shopper: Shopper, orderId?: string): Promise<OrderView> {
  return toOrderView(await findOwnOrder(shopper, orderId));
}

export async function trackOrder(shopper: Shopper, input: OrderRefInput = {}): Promise<OrderView> {
  const { order_id } = OrderRefInput.parse(input);
  await advanceDueOrders(); // never report a stale status, even if the background tick is late
  return getOrderView(shopper, order_id);
}

export async function listOrders(shopper: Shopper): Promise<OrderView[]> {
  const rows = await db.select().from(orders).where(eq(orders.userId, shopper.userId)).orderBy(desc(orders.placedAt)).limit(50);
  return Promise.all(rows.map(toOrderView));
}

export async function cancelOrder(shopper: Shopper, input: CancelOrderInput): Promise<OrderView> {
  const { order_id } = CancelOrderInput.parse(input);
  await advanceDueOrders();
  await db.transaction(async (tx) => {
    const [order] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, order_id), eq(orders.userId, shopper.userId)))
      .for('update');
    if (!order) throw new AppError('NOT_FOUND', `No order ${order_id} for this user.`);
    if (order.status !== 'PLACED' && order.status !== 'ACCEPTED') {
      throw new AppError('CANNOT_CANCEL', `Order ${order.id} is ${STATUS_LABELS[order.status].toLowerCase()} and can no longer be cancelled.`, {
        status: order.status,
      });
    }
    const now = clock.now();
    await tx.update(orders).set({ status: 'CANCELLED', updatedAt: now, nextTransitionAt: null }).where(eq(orders.id, order.id));
    await tx.insert(orderEvents).values({ orderId: order.id, status: 'CANCELLED', at: now });
  });
  orderChanged({ orderId: order_id, userId: shopper.userId });
  return getOrderView(shopper, order_id);
}
