import { createApp } from './app';
import { env } from './config/env';
import { pool } from './db/client';
import { runMigrations } from './db/migrate';
import { startSimulator, stopSimulator } from './commerce/simulator';

// Apply any new database migrations before serving (Render's free plan has no pre-deploy step).
// Drizzle records what ran, so this only applies what is new.
await runMigrations();
console.log('Database migrations are up to date.');

const app = createApp();
const server = app.listen(env.PORT, () => {
  console.log(`Twiggy server listening on ${env.APP_URL} (port ${env.PORT})`);
  startSimulator();
  console.log(`Order simulator running at ${env.SIMULATOR_SPEED}x speed.`);
});

function shutdown(signal: string) {
  console.log(`${signal} received, shutting down.`);
  stopSimulator();
  server.close(() => {
    pool.end().finally(() => process.exit(0));
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
