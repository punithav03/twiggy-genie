import { Router, type Response } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { isProduction, isTest } from '../config/env';
import { currentUser, requireUser } from '../auth/middleware';
import { getDummyHash, verifyPassword } from '../auth/password';
import { SESSION_COOKIE, createSession, deleteSession } from '../auth/sessions';
import {
  LoginInput,
  ProfileUpdateInput,
  SignupInput,
  createUser,
  findUserByEmail,
  publicUser,
  updateProfile,
} from '../auth/users';
import { removeUnsafeItems } from '../commerce/cart';
import { shopperFromUser } from '../commerce/shopper';
import { AppError } from '../lib/errors';

export const authRouter = Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  // Per network (IPv6 /56 subnet) and email, so one attacker cannot rotate addresses.
  keyGenerator: (req) => `${ipKeyGenerator(req.ip ?? '')}:${String(req.body?.email ?? '').toLowerCase()}`,
  handler: () => {
    throw new AppError('RATE_LIMITED', 'Too many sign-in attempts. Wait 15 minutes and try again.');
  },
});

const signupLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 20,
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: () => {
    throw new AppError('RATE_LIMITED', 'Too many sign-ups from this network. Try again later.');
  },
});

function setSessionCookie(res: Response, value: string, expires: Date) {
  res.cookie(SESSION_COOKIE, value, {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    path: '/',
    expires,
  });
}

authRouter.post('/auth/signup', signupLimiter, async (req, res) => {
  const input = SignupInput.parse(req.body);
  const user = await createUser(input);
  const session = await createSession(user.id);
  setSessionCookie(res, session.cookieValue, session.expiresAt);
  res.status(201).json({ user: publicUser(user) });
});

authRouter.post('/auth/login', loginLimiter, async (req, res) => {
  const { email, password } = LoginInput.parse(req.body);
  const user = await findUserByEmail(email);
  // Always run a hash check so response time does not reveal whether the email exists.
  const ok = user?.passwordHash
    ? await verifyPassword(user.passwordHash, password)
    : (await verifyPassword(await getDummyHash(), password), false);
  if (!user || !ok) throw new AppError('INVALID_CREDENTIALS', 'Email or password is incorrect.');
  const session = await createSession(user.id);
  setSessionCookie(res, session.cookieValue, session.expiresAt);
  res.json({ user: publicUser(user) });
});

/**
 * Demo sign-in has its own generous limit: it creates nothing, and a judging panel on one
 * network must never be locked out of the demo accounts. Still bounded against abuse.
 */
const demoLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: 300,
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.ip ?? ''),
  handler: () => {
    throw new AppError('RATE_LIMITED', 'Too many demo sign-ins from this network. Wait a few minutes and try again.');
  },
});

/** One-click sign-in for the three public demo accounts (README "Test logins"). Nothing else. */
const DEMO_EMAILS: Record<string, string> = {
  veg: 'veg.demo@twiggy.app',
  jain: 'jain.demo@twiggy.app',
  nonveg: 'nonveg.demo@twiggy.app',
};
authRouter.post('/auth/demo', demoLimiter, async (req, res) => {
  const email = DEMO_EMAILS[String(req.body?.account ?? '')];
  if (!email) throw new AppError('VALIDATION_ERROR', 'account must be one of: veg, jain, nonveg.');
  const user = await findUserByEmail(email);
  if (!user) throw new AppError('NOT_FOUND', 'Demo accounts are not set up on this server (DEMO_PASSWORD not configured).');
  const session = await createSession(user.id);
  setSessionCookie(res, session.cookieValue, session.expiresAt);
  res.json({ user: publicUser(user) });
});

authRouter.post('/auth/logout', async (req, res) => {
  const cookie: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof cookie === 'string') await deleteSession(cookie);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.status(204).end();
});

authRouter.get('/me', requireUser, (req, res) => {
  res.json({ user: publicUser(currentUser(req)) });
});

authRouter.put('/me', requireUser, async (req, res) => {
  const input = ProfileUpdateInput.parse(req.body);
  const user = await updateProfile(currentUser(req).id, input);
  const removed = await removeUnsafeItems(shopperFromUser(user));
  res.json({ user: publicUser(user), removed_from_cart: removed });
});
