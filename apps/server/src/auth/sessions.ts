import { and, eq, gt, isNull } from 'drizzle-orm';
import { db } from '../db/client';
import { accessTokens, sessions, users, type User } from '../db/schema';
import { randomSecret, sha256 } from '../lib/crypto';

export const SESSION_COOKIE = 'twiggy_session';
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const TOKEN_PREFIX = 'tgy_';
export const USER_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

// ------------------------------------------------------------------ sessions

export async function createSession(userId: string): Promise<{ cookieValue: string; expiresAt: Date }> {
  const cookieValue = randomSecret(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await db.insert(sessions).values({ id: sha256(cookieValue), userId, expiresAt });
  return { cookieValue, expiresAt };
}

export async function userFromSession(cookieValue: string): Promise<User | undefined> {
  const [row] = await db
    .select({ user: users })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(cookieValue)), gt(sessions.expiresAt, new Date())));
  return row?.user;
}

export async function deleteSession(cookieValue: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sha256(cookieValue)));
}

// ------------------------------------------------------------------ bearer tokens

export async function createAccessToken(
  userId: string,
  opts: { label: string; source: 'manual' | 'eval' | 'oauth'; ttlMs?: number },
): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = TOKEN_PREFIX + randomSecret(32);
  const expiresAt = new Date(Date.now() + (opts.ttlMs ?? USER_TOKEN_TTL_MS));
  const [row] = await db
    .insert(accessTokens)
    .values({ userId, tokenHash: sha256(token), label: opts.label, source: opts.source, expiresAt })
    .returning({ id: accessTokens.id });
  return { token, id: row!.id, expiresAt };
}

export async function userFromAccessToken(token: string): Promise<User | undefined> {
  return (await verifyAccessToken(token))?.user;
}

/** Resolves a bearer token to its user and expiry, or undefined if unknown, revoked or expired. */
export async function verifyAccessToken(token: string): Promise<{ user: User; expiresAt: Date } | undefined> {
  if (!token.startsWith(TOKEN_PREFIX)) return undefined;
  const [row] = await db
    .select({ user: users, tokenId: accessTokens.id, lastUsedAt: accessTokens.lastUsedAt, expiresAt: accessTokens.expiresAt })
    .from(accessTokens)
    .innerJoin(users, eq(users.id, accessTokens.userId))
    .where(
      and(eq(accessTokens.tokenHash, sha256(token)), isNull(accessTokens.revokedAt), gt(accessTokens.expiresAt, new Date())),
    );
  if (!row) return undefined;
  // Record use at most once a minute to avoid a write on every MCP call.
  if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) {
    await db.update(accessTokens).set({ lastUsedAt: new Date() }).where(eq(accessTokens.id, row.tokenId));
  }
  return { user: row.user, expiresAt: row.expiresAt };
}
