import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from '../config/env';
import * as schema from './schema';

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: 10,
  // Managed Postgres (Neon) requires verified TLS; local docker does not use TLS.
  ssl: /sslmode=require|neon\.tech/.test(env.DATABASE_URL) ? true : undefined,
});

export const db = drizzle(pool, { schema });
export type Db = typeof db;
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
