import { createApp } from './app';
import { env } from './config/env';
import { pool } from './db/client';
import { startSimulator, stopSimulator } from './commerce/simulator';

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
