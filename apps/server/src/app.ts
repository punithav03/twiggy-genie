import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { authRouter } from './api/auth.routes';
import { commerceRouter } from './api/commerce.routes';
import { publicRouter } from './api/public.routes';
import { authenticate } from './auth/middleware';
import { isProduction } from './config/env';
import { AppError } from './lib/errors';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // behind Render's proxy: real client IP for rate limits
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const api = express.Router();
  api.use(authenticate);
  api.use(publicRouter);
  api.use(authRouter);
  api.use(commerceRouter);
  app.use('/api', api);

  app.use('/api', (_req, _res, next) => next(new AppError('NOT_FOUND', 'No such endpoint.')));
  app.use(errorHandler);
  return app;
}

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: err.toJSON() });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Some fields are missing or invalid.',
        details: { issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      },
    });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Request body must be valid JSON.' } });
    return;
  }
  console.error(err);
  res.status(500).json({
    error: { code: 'INTERNAL_ERROR', message: isProduction ? 'Something went wrong.' : String(err?.message ?? err) },
  });
};
