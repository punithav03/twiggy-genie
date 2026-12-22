import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Cart } from './types';

interface CartState {
  cart: Cart | null;
  refresh: () => Promise<void>;
  setQuantity: (dishId: string, quantity: number) => Promise<void>;
  clear: () => Promise<void>;
  /** Increases when items are added, so the badge can "bump". */
  pulse: number;
}

const CartContext = createContext<CartState | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [pulse, setPulse] = useState(0);

  const apply = useCallback((next: Cart) => {
    setCart((prev) => {
      if (prev && next.item_count > prev.item_count) setPulse((p) => p + 1);
      return next;
    });
  }, []);
  const refresh = useCallback(async () => apply(await api<Cart>('/cart')), [apply]);
  const setQuantity = useCallback(
    async (dishId: string, quantity: number) => apply(await api<Cart>(`/cart/items/${dishId}`, { method: 'PATCH', body: { quantity } })),
    [apply],
  );
  const clear = useCallback(async () => apply(await api<Cart>('/cart', { method: 'DELETE' })), [apply]);

  useEffect(() => {
    refresh().catch(() => undefined);
    // An AI assistant (Claude, ChatGPT) may change the cart over MCP: refresh when the tab regains focus.
    const onFocus = () => refresh().catch(() => undefined);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const value = useMemo(() => ({ cart, refresh, setQuantity, clear, pulse }), [cart, refresh, setQuantity, clear, pulse]);
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
