import type { NextFunction, Request, Response } from 'express';
import type { User } from '../db/schema';
import { AppError } from '../lib/errors';
import { SESSION_COOKIE, userFromAccessToken, userFromSession } from './sessions';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      authMethod?: 'session' | 'bearer';
    }
  }
}

export function bearerToken(req: Request): string | undefined {
  const header = req.get('authorization');
  const match = header?.match(/^Bearer\s+(\S+)$/i);
  return match?.[1];
}

/** Resolves the user from a session cookie or a bearer token. Never throws. */
export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = bearerToken(req);
  if (token) {
    const user = await userFromAccessToken(token);
    if (user) {
      req.user = user;
      req.authMethod = 'bearer';
    }
    return next();
  }
  const cookie: unknown = req.cookies?.[SESSION_COOKIE];
  if (typeof cookie === 'string' && cookie.length > 0) {
    const user = await userFromSession(cookie);
    if (user) {
      req.user = user;
      req.authMethod = 'session';
    }
  }
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) throw new AppError('UNAUTHORIZED', 'Sign in, or send a valid bearer token.');
  next();
}

/** Narrowing helper for route handlers that run after requireUser. */
export function currentUser(req: Request): User {
  if (!req.user) throw new AppError('UNAUTHORIZED', 'Sign in, or send a valid bearer token.');
  return req.user;
}
