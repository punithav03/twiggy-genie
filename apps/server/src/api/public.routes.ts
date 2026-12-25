import { env } from '../config/env';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { ALLERGENS, ALLERGEN_LABELS, AREAS, CITIES, DIETS, DIET_LABELS } from '@twiggy/shared';
import { isTest } from '../config/env';
import { EVAL_TOKEN_TTL_MS, createAccessToken } from '../auth/sessions';
import { EvalTokenInput, createEvalUser } from '../auth/users';
import { AppError } from '../lib/errors';

export const publicRouter = Router();

/** Options for sign-up and profile forms. */
publicRouter.get('/meta', (_req, res) => {
  res.json({
    cities: CITIES.map((c) => ({ name: c, areas: AREAS[c].map((a) => a.name) })),
    diets: DIETS.map((d) => ({ value: d, label: DIET_LABELS[d] })),
    allergens: ALLERGENS.map((a) => ({ value: a, label: ALLERGEN_LABELS[a] })),
    // How much faster than real life the order simulator runs, so the app can say so honestly.
    simulator_speed: env.SIMULATOR_SPEED,
  });
});

const evalLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600, // a test harness may mint a token per case, in parallel
  skip: () => isTest,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: () => {
    throw new AppError('RATE_LIMITED', 'Too many test users created. Try again in a minute.');
  },
});

/**
 * Contract (used by external automated tests):
 *   POST /api/eval/token  {"diet", "allergens", "city", "budget"}  ->  {"token": "..."}
 * Creates a fresh token-only user with that profile. The token is a valid
 * MCP bearer token and expires after 24 hours.
 */
publicRouter.post('/eval/token', evalLimiter, async (req, res) => {
  const input = EvalTokenInput.parse(req.body ?? {});
  const user = await createEvalUser(input);
  const { token } = await createAccessToken(user.id, { label: 'eval', source: 'eval', ttlMs: EVAL_TOKEN_TTL_MS });
  res.status(201).json({ token });
});
