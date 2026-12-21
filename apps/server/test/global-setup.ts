/** Prepares the test database once per run: schema + dataset. */
export default async function setup() {
  const { runMigrations } = await import('../src/db/migrate');
  const { seedCatalog } = await import('../src/db/seed');
  const { pool } = await import('../src/db/client');
  await runMigrations();
  await seedCatalog();
  await pool.end();
}
