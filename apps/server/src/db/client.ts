import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env';
import * as schema from './schema';

// Managed Postgres (Neon) requires TLS; local docker does not. When TLS is on we
// verify the certificate ourselves (rejectUnauthorized), so the URL's sslmode is dropped to
// avoid the driver's ambiguous-sslmode warning.
const useTls = /sslmode=require|neon\.tech/.test(env.DATABASE_URL);
const connectionString = useTls ? withoutSslMode(env.DATABASE_URL) : env.DATABASE_URL;

function withoutSslMode(url: string): string {
  const u = new URL(url);
  u.searchParams.delete('sslmode');
  u.searchParams.delete('channel_binding');
  return u.toString();
}

export const pool = new pg.Pool({
  connectionString,
  max: 10,
  ssl: useTls ? { rejectUnauthorized: true } : undefined,
});

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
