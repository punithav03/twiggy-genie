import { Router, type Request, type Response } from 'express';
import { currentUser, requireUser } from '../auth/middleware';
import { addToCart, clearCart, updateCartItem, viewCart } from '../commerce/cart';
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from '../commerce/orders';
import { onOrderChange } from '../commerce/order-events';
import { cityWeather } from '../commerce/weather';
import { getMenu, searchRestaurants } from '../commerce/search';
import { shopperFromUser } from '../commerce/shopper';
import { env } from '../config/env';
import { usualDish } from '../agent/genie';

export const commerceRouter = Router();
commerceRouter.use(requireUser);

const shopper = (req: Parameters<typeof currentUser>[0]) => shopperFromUser(currentUser(req));

/** Query strings arrive as text; repeated params (?exclude_allergens=a&exclude_allergens=b) as arrays. */
function queryInput(query: Record<string, unknown>) {
  const out: Record<string, unknown> = { ...query };
  if (typeof out.exclude_allergens === 'string') out.exclude_allergens = out.exclude_allergens.split(',');
  return out;
}

commerceRouter.get('/restaurants', async (req, res) => {
  res.json(await searchRestaurants(shopper(req), queryInput(req.query)));
});

commerceRouter.get('/restaurants/:id/menu', async (req, res) => {
  res.json(await getMenu(shopper(req), { ...queryInput(req.query), restaurant_id: req.params.id }));
});

/**
 * "Your usual" (G2) for the home screen: the same dish Genie calls the usual (ordered most often),
 * as a card the app can show. Null for a new user, or when the dish no longer fits the profile.
 */
commerceRouter.get('/usual', async (req, res) => {
  const user = currentUser(req);
  const u = await usualDish(user);
  if (!u) { res.json({ usual: null }); return; }
  // Through the normal menu call, so diet, allergens and the current menu still apply.
  const menu = await getMenu(shopper(req), { restaurant_id: u.restaurant_id }).catch(() => null);
  const dish = menu?.dishes.find((d) => d.id === u.dish_id);
  res.json({ usual: dish ? { ...dish, restaurant_id: menu!.restaurant.id, restaurant_name: menu!.restaurant.name, restaurant_open: menu!.restaurant.is_open, times: u.times } : null });
});

/** Current weather in the user's city and a matching suggestion (bonus). Null when unavailable. */
commerceRouter.get('/weather', async (req, res) => {
  res.json({ weather: await cityWeather(currentUser(req).city) });
});

commerceRouter.get('/cart', async (req, res) => {
  res.json(await viewCart(shopper(req)));
});

commerceRouter.post('/cart/items', async (req, res) => {
  res.json(await addToCart(shopper(req), req.body));
});

commerceRouter.patch('/cart/items/:dishId', async (req, res) => {
  res.json(await updateCartItem(shopper(req), { dish_id: req.params.dishId, quantity: req.body?.quantity }));
});

commerceRouter.delete('/cart/items/:dishId', async (req, res) => {
  res.json(await updateCartItem(shopper(req), { dish_id: req.params.dishId, quantity: 0 }));
});

commerceRouter.delete('/cart', async (req, res) => {
  res.json(await clearCart(shopper(req)));
});

// ------------------------------------------------------------------ orders

commerceRouter.post('/orders/preview', async (req, res) => {
  res.json(await previewOrder(shopper(req)));
});

commerceRouter.post('/orders', async (req, res) => {
  res.status(201).json(await placeOrder(shopper(req), req.body ?? {}));
});

commerceRouter.get('/orders', async (req, res) => {
  res.json({ orders: await listOrders(shopper(req)) });
});

/**
 * Live order status pushed to the browser as server-sent events (G3): one `order` event at once,
 * another the moment the order changes (simulator step, cancel), and a refresh every 15 s so the
 * minutes count down. `latest` follows the user's most recent order (for the live status pill).
 */
async function streamOrder(req: Request, res: Response, which: { order_id?: string }) {
  const s = shopper(req);
  // Listen for the disconnect before the first await: a client that leaves during it would
  // otherwise be missed, and its timer and listener would run for the life of the process.
  let closed = false;
  let stop = () => undefined as void;
  req.on('close', () => { closed = true; stop(); });
  const first = await trackOrder(s, which); // 404 if it isn't this user's order
  if (closed) return;
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  const send = (view: Awaited<ReturnType<typeof trackOrder>>) => { res.write(`event: order\ndata: ${JSON.stringify(view)}\n\n`); };
  send(first);
  let busy = false;
  let again = false;
  const refresh = async () => {
    if (closed || res.writableEnded) return;
    // A change that lands while a refresh is running must not be lost: run once more after it.
    if (busy) { again = true; return; }
    busy = true;
    try {
      do { again = false; send(await trackOrder(s, which)); } while (again && !closed && !res.writableEnded);
    } catch { /* order gone: keep the stream quiet */ } finally { busy = false; }
  };
  const off = onOrderChange((c) => {
    if (c.userId === s.userId && (!which.order_id || c.orderId === which.order_id)) void refresh();
  });
  // The countdown: about one push per displayed minute (6 s at 10x speed), never slower than 15 s.
  const tick = setInterval(() => void refresh(), Math.min(15_000, Math.max(3_000, Math.round(60_000 / env.SIMULATOR_SPEED))));
  stop = () => { off(); clearInterval(tick); };
  if (closed) stop();
}

commerceRouter.get('/orders/latest/stream', async (req, res) => {
  await streamOrder(req, res, {});
});

commerceRouter.get('/orders/:id/stream', async (req, res) => {
  await streamOrder(req, res, { order_id: req.params.id });
});

commerceRouter.get('/orders/latest', async (req, res) => {
  res.json(await trackOrder(shopper(req)));
});

commerceRouter.get('/orders/:id', async (req, res) => {
  res.json(await trackOrder(shopper(req), { order_id: req.params.id }));
});

commerceRouter.post('/orders/:id/cancel', async (req, res) => {
  res.json(await cancelOrder(shopper(req), { order_id: req.params.id }));
});
