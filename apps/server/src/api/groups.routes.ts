import { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { currentUser, requireUser } from '../auth/middleware';
import { isTest } from '../config/env';
import { activeGroup, closeGroups, createGroup, guestAdd, guestMenu, guestRemove, guestView } from '../commerce/groups';
import { shopperFromUser } from '../commerce/shopper';
import { AppError } from '../lib/errors';

/** Group orders (bonus). Host routes need sign-in; guest routes only need the link's code. */
export const groupsRouter = Router();

const guestLimiter = rateLimit({
  windowMs: 60_000,
  limit: 40,
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  handler: () => { throw new AppError('RATE_LIMITED', 'Too many changes at once. Wait a moment and try again.'); },
});

const guestId = (v: unknown) => z.string().trim().min(8).max(64).regex(/^[A-Za-z0-9-]+$/).optional().parse(v || undefined);

// host
groupsRouter.post('/groups', requireUser, async (req, res) => {
  res.status(201).json(await createGroup(shopperFromUser(currentUser(req)), req.body ?? {}));
});
groupsRouter.get('/groups/active', requireUser, async (req, res) => {
  res.json({ group: await activeGroup(shopperFromUser(currentUser(req))) });
});
groupsRouter.delete('/groups/active', requireUser, async (req, res) => {
  await closeGroups(currentUser(req).id);
  res.json({ group: null });
});

// guests (anyone with the link)
groupsRouter.get('/groups/:code', guestLimiter, async (req, res) => {
  res.json(await guestView(String(req.params.code), guestId(req.query.guest_id)));
});
groupsRouter.get('/groups/:code/menu', guestLimiter, async (req, res) => {
  res.json(await guestMenu(String(req.params.code)));
});
groupsRouter.post('/groups/:code/items', guestLimiter, async (req, res) => {
  res.status(201).json(await guestAdd(String(req.params.code), req.body ?? {}));
});
groupsRouter.delete('/groups/:code/items/:id', guestLimiter, async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  res.json(await guestRemove(String(req.params.code), guestId(req.query.guest_id) ?? '', id));
});
