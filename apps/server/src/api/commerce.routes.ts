import { Router } from 'express';
import { currentUser, requireUser } from '../auth/middleware';
import { addToCart, clearCart, updateCartItem, viewCart } from '../commerce/cart';
import { cancelOrder, listOrders, placeOrder, previewOrder, trackOrder } from '../commerce/orders';
import { getMenu, searchRestaurants } from '../commerce/search';
import { shopperFromUser } from '../commerce/shopper';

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

commerceRouter.get('/orders/latest', async (req, res) => {
  res.json(await trackOrder(shopper(req)));
});

commerceRouter.get('/orders/:id', async (req, res) => {
  res.json(await trackOrder(shopper(req), { order_id: req.params.id }));
});

commerceRouter.post('/orders/:id/cancel', async (req, res) => {
  res.json(await cancelOrder(shopper(req), { order_id: req.params.id }));
});
