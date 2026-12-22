import { and, desc, eq, isNull, ne } from 'drizzle-orm';
import { Router } from 'express';
import { z } from 'zod';
import { currentUser, requireUser } from '../auth/middleware';
import { createAccessToken } from '../auth/sessions';
import { db } from '../db/client';
import { accessTokens } from '../db/schema';
import { AppError } from '../lib/errors';

/** MCP access tokens for the "Connect AI apps" page. A token is shown once, then only its label. */
export const tokensRouter = Router();
tokensRouter.use(requireUser);

const CreateInput = z.object({ label: z.string().trim().min(1).max(60).default('My AI app') });

tokensRouter.get('/tokens', async (req, res) => {
  const rows = await db
    .select({
      id: accessTokens.id,
      label: accessTokens.label,
      createdAt: accessTokens.createdAt,
      expiresAt: accessTokens.expiresAt,
      lastUsedAt: accessTokens.lastUsedAt,
    })
    .from(accessTokens)
    .where(and(eq(accessTokens.userId, currentUser(req).id), isNull(accessTokens.revokedAt), ne(accessTokens.source, 'eval')))
    .orderBy(desc(accessTokens.createdAt));
  res.json({ tokens: rows });
});

tokensRouter.post('/tokens', async (req, res) => {
  if (req.authMethod !== 'session') throw new AppError('FORBIDDEN', 'Create tokens from a signed-in browser session.');
  const { label } = CreateInput.parse(req.body ?? {});
  const t = await createAccessToken(currentUser(req).id, { label, source: 'manual' });
  res.status(201).json({ id: t.id, label, token: t.token, expires_at: t.expiresAt });
});

tokensRouter.delete('/tokens/:id', async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) throw new AppError('NOT_FOUND', 'No such token.');
  const [row] = await db
    .update(accessTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(accessTokens.id, id.data), eq(accessTokens.userId, currentUser(req).id), isNull(accessTokens.revokedAt)))
    .returning({ id: accessTokens.id });
  if (!row) throw new AppError('NOT_FOUND', 'No such token.');
  res.status(204).end();
});
