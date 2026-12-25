import { and, eq, isNotNull, lte } from 'drizzle-orm';
import type { OrderStatus } from '@twiggy/shared';
import { env } from '../config/env';
import { db } from '../db/client';
import { orderEvents, orders, type Order } from '../db/schema';
import { clock } from '../lib/clock';
import { orderChanged } from './order-events';

/**
 * Order status simulator (PRD 6.11).
 *
 *   PLACED            30 s real time   (fixed: a safe window to cancel)
 *   ACCEPTED          60 s real time   (fixed: cancelling still allowed)
 *   PREPARING         prep minutes   ÷ SIMULATOR_SPEED
 *   OUT_FOR_DELIVERY  travel minutes ÷ SIMULATOR_SPEED
 *   DELIVERED         final
 *
 * Each order stores when its next step is due. A background tick (and every
 * track/cancel call) moves due orders forward one step at a time, stamping
 * each event with the time it was due, so the timeline stays accurate even
 * after a restart.
 */

export const PLACED_HOLD_MS = 30_000;
export const ACCEPTED_HOLD_MS = 60_000;
const MIN_STAGE_MS = 10_000;

export const STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: 'Order placed',
  ACCEPTED: 'Accepted by the restaurant',
  PREPARING: 'Being prepared',
  OUT_FOR_DELIVERY: 'Out for delivery',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
};

const NEXT: Partial<Record<OrderStatus, OrderStatus>> = {
  PLACED: 'ACCEPTED',
  ACCEPTED: 'PREPARING',
  PREPARING: 'OUT_FOR_DELIVERY',
  OUT_FOR_DELIVERY: 'DELIVERED',
};

const orderMinutesToMs = (minutes: number) => Math.max(MIN_STAGE_MS, Math.round((minutes * 60_000) / env.SIMULATOR_SPEED));

/** How long an order stays in `status` before moving on, in real milliseconds. */
export function stageDurationMs(status: OrderStatus, order: Pick<Order, 'prepMinutes' | 'travelMinutes'>): number | null {
  switch (status) {
    case 'PLACED':
      return PLACED_HOLD_MS;
    case 'ACCEPTED':
      return ACCEPTED_HOLD_MS;
    case 'PREPARING':
      return orderMinutesToMs(order.prepMinutes);
    case 'OUT_FOR_DELIVERY':
      return orderMinutesToMs(order.travelMinutes);
    default:
      return null;
  }
}

export function firstTransitionAt(placedAt: Date): Date {
  return new Date(placedAt.getTime() + PLACED_HOLD_MS);
}

/**
 * Time left until delivery, in order minutes (the unit the user was promised).
 * Before cooking starts the full ETA remains; then prep and travel count down.
 */
export function minutesRemaining(order: Order, now: Date): number {
  const leftOfStage = (status: OrderStatus, minutes: number) => {
    if (!order.nextTransitionAt) return 0;
    const total = stageDurationMs(status, order)!;
    const left = Math.max(0, order.nextTransitionAt.getTime() - now.getTime());
    return Math.ceil((minutes * left) / total);
  };
  switch (order.status) {
    case 'PLACED':
    case 'ACCEPTED':
      return order.prepMinutes + order.travelMinutes;
    case 'PREPARING':
      return leftOfStage('PREPARING', order.prepMinutes) + order.travelMinutes;
    case 'OUT_FOR_DELIVERY':
      return leftOfStage('OUT_FOR_DELIVERY', order.travelMinutes);
    default:
      return 0;
  }
}

/** How far the current stage has run, 0..1 (1 when final). */
export function stageProgress(order: Order, now: Date): number {
  const total = stageDurationMs(order.status, order);
  if (!total || !order.nextTransitionAt) return 1;
  const left = Math.max(0, order.nextTransitionAt.getTime() - now.getTime());
  return Math.max(0, Math.min(1, 1 - left / total));
}

/** Moves every order whose next step is due. Returns how many steps were taken. */
export async function advanceDueOrders(): Promise<number> {
  let steps = 0;
  for (;;) {
    const changed: Array<{ orderId: string; userId: string }> = [];
    const advanced = await db.transaction(async (tx) => {
      const now = clock.now();
      const due = await tx
        .select()
        .from(orders)
        .where(and(isNotNull(orders.nextTransitionAt), lte(orders.nextTransitionAt, now)))
        .limit(100)
        .for('update', { skipLocked: true });
      for (const order of due) {
        const next = NEXT[order.status];
        const at = order.nextTransitionAt!;
        if (!next) {
          await tx.update(orders).set({ nextTransitionAt: null }).where(eq(orders.id, order.id));
          continue;
        }
        const hold = stageDurationMs(next, order);
        await tx
          .update(orders)
          .set({ status: next, updatedAt: at, nextTransitionAt: hold === null ? null : new Date(at.getTime() + hold) })
          .where(eq(orders.id, order.id));
        await tx.insert(orderEvents).values({ orderId: order.id, status: next, at });
        changed.push({ orderId: order.id, userId: order.userId });
      }
      return due.length;
    });
    for (const c of changed) orderChanged(c); // after commit: push to open streams
    steps += advanced;
    if (advanced === 0) return steps;
  }
}

let timer: NodeJS.Timeout | undefined;

export function startSimulator(intervalMs = 2_000): void {
  if (timer) return;
  timer = setInterval(() => {
    advanceDueOrders().catch((err) => console.error('Order simulator tick failed:', err));
  }, intervalMs);
  timer.unref();
}

export function stopSimulator(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}
