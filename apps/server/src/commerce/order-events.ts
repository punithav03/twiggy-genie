import { EventEmitter } from 'node:events';

/**
 * In-process signal that an order changed (placed, a simulator step, cancelled).
 * The SSE streams in api/commerce.routes.ts listen to it and push the new state
 * to the browser at once (G3). Fired only after the database change is committed.
 */
export interface OrderChange { orderId: string; userId: string }

const bus = new EventEmitter();
bus.setMaxListeners(0); // one listener per open stream

export function orderChanged(change: OrderChange): void {
  bus.emit('change', change);
}

export function onOrderChange(listener: (change: OrderChange) => void): () => void {
  bus.on('change', listener);
  return () => bus.off('change', listener);
}
