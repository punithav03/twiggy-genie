import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import { ZodError } from 'zod';
import { authRouter } from './api/auth.routes';
import { chatRouter } from './api/chat.routes';
import { commerceRouter } from './api/commerce.routes';
import { groupsRouter } from './api/groups.routes';
import { publicRouter } from './api/public.routes';
import { tokensRouter } from './api/tokens.routes';
import { authenticate } from './auth/middleware';
import { isProduction } from './config/env';
import { AppError } from './lib/errors';
import { mcpRouter } from './mcp/route';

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

  // MCP clients may run in a browser. Auth is a bearer token (never a cookie),
  // so allowing any origin does not expose sessions.
  app.use('/mcp', (req, res, next) => {
    res.set({
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'POST, GET, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, Mcp-Protocol-Version, Mcp-Session-Id, Last-Event-ID',
      'Access-Control-Expose-Headers': 'WWW-Authenticate, Mcp-Session-Id',
      'Access-Control-Max-Age': '86400',
    });
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use('/mcp', mcpRouter);

  const api = express.Router();
  api.use(authenticate);
  api.use(publicRouter);
  // Before the routers whose blanket sign-in check covers everything they see (tokens, commerce):
  // guests open group order links without an account.
  api.use(groupsRouter);
  api.use(authRouter);
  api.use(tokensRouter);
  api.use(chatRouter);
  api.use(commerceRouter);
  app.use('/api', api);

  app.use('/api', (_req, _res, next) => next(new AppError('NOT_FOUND', 'No such endpoint.')));

  // Genie web app (built by apps/web). Same origin as the API and MCP server.
  const webDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    app.get(/^\/(?!api|mcp|health).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
  }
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
