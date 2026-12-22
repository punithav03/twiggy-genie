import { Router, type Request, type Response } from 'express';
import { requireBearerAuth } from '@modelcontextprotocol/sdk/server/auth/middleware/bearerAuth.js';
import { InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import type { OAuthTokenVerifier } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { verifyAccessToken } from '../auth/sessions';
import type { User } from '../db/schema';
import { createTwiggyMcpServer } from './tools';

/**
 * Twiggy MCP server at /mcp: Streamable HTTP, stateless, one bearer token per user.
 *
 * Stateless means every POST carries its own auth and gets a fresh server bound
 * to that user. Nothing is shared between users, and any instance can serve any
 * request (no sticky sessions needed when scaling).
 */

const tokenVerifier: OAuthTokenVerifier = {
  async verifyAccessToken(token) {
    const result = await verifyAccessToken(token);
    if (!result) throw new InvalidTokenError('Invalid, expired or revoked token. Get a new one (see README).');
    return {
      token,
      clientId: result.user.id,
      scopes: [],
      expiresAt: Math.floor(result.expiresAt.getTime() / 1000),
      extra: { user: result.user },
    };
  },
};

export const mcpRouter = Router();

mcpRouter.use(requireBearerAuth({ verifier: tokenVerifier }));

mcpRouter.post('/', async (req: Request, res: Response) => {
  const user = req.auth?.extra?.user as User | undefined;
  if (!user) {
    res.status(401).json({ error: 'invalid_token' });
    return;
  }
  const server = createTwiggyMcpServer(user);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error('MCP request failed:', err);
    if (!res.headersSent) {
      res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null });
    }
  }
});

// Stateless server: no server-initiated stream and no sessions to end.
const methodNotAllowed = (_req: Request, res: Response) => {
  res
    .status(405)
    .set('Allow', 'POST')
    .json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed. Use POST.' }, id: null });
};
mcpRouter.get('/', methodNotAllowed);
mcpRouter.delete('/', methodNotAllowed);
