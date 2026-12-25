import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Cart } from './types';

interface CartState {
  cart: Cart | null;
  refresh: () => Promise<void>;
  setQuantity: (dishId: string, quantity: number) => Promise<void>;
  clear: () => Promise<void>;
  /** Adds one of a dish. replace=true empties a cart from another restaurant first. */
  add: (dishId: string, replace?: boolean) => Promise<void>;
  /** Increases when items are added, so the badge can "bump". */
  pulse: number;
  /** The cart panel (right side on desktop, bottom sheet on phone). */
  panelOpen: boolean;
  setPanelOpen: (open: boolean) => void;
  togglePanel: () => void;
}

/** Desktop and tablet: the panel pops open when something is added. Phones show the badge instead. */
const autoOpens = () => window.matchMedia('(min-width: 761px)').matches;

const CartContext = createContext<CartState | null>(null);

export function CartProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [pulse, setPulse] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const togglePanel = useCallback(() => setPanelOpen((o) => !o), []);

  const lastCount = useRef<number | null>(null);
  const lastVersion = useRef(-1);
  const apply = useCallback((next: Cart) => {
    // Replies can arrive out of order (a refresh that started before a change): never go back in time.
    if (next.version < lastVersion.current) return;
    lastVersion.current = next.version;
    const before = lastCount.current;
    lastCount.current = next.item_count;
    setCart(next);
    if (before !== null && next.item_count > before) {
      setPulse((p) => p + 1);
      if (autoOpens()) setPanelOpen(true);
    }
  }, []);
  const refresh = useCallback(async () => apply(await api<Cart>('/cart')), [apply]);
  const setQuantity = useCallback(
    async (dishId: string, quantity: number) => apply(await api<Cart>(`/cart/items/${dishId}`, { method: 'PATCH', body: { quantity } })),
    [apply],
  );
  const add = useCallback(
    async (dishId: string, replace = false) => {
      apply(await api<Cart>('/cart/items', { method: 'POST', body: { dish_id: dishId, quantity: 1, ...(replace ? { replace_cart: true } : {}) } }));
      // Every Add the user taps shows the cart, even when the count stays the same (a new cart).
      setPulse((p) => p + 1);
      if (autoOpens()) setPanelOpen(true);
    },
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

  const value = useMemo(
    () => ({ cart, refresh, setQuantity, clear, add, pulse, panelOpen, setPanelOpen, togglePanel }),
    [cart, refresh, setQuantity, clear, add, pulse, panelOpen, togglePanel],
  );
  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
