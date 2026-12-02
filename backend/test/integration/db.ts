import { readFileSync } from 'fs';
import { join } from 'path';
import { Client, Pool } from 'pg';

/**
 * Integration tests use their own database (app_test) on the same Postgres server,
 * so they never touch the data you see in the app.
 */
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://app:app@localhost:5432/app_test';

/** Creates the test database if needed and rebuilds the schema from db/init.sql. */
export async function createTestPool(): Promise<Pool> {
  const url = new URL(TEST_DATABASE_URL);
  const dbName = url.pathname.slice(1);

  const adminUrl = new URL(TEST_DATABASE_URL);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error(
      `Cannot reach Postgres for integration tests (${(err as Error).message || (err as { code?: string }).code}). ` +
        'Start it with: docker compose up -d db',
    );
  }
  const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (exists.rowCount === 0) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();

  const pool = new Pool({ connectionString: TEST_DATABASE_URL, max: 10 });
  const schema = readFileSync(join(__dirname, '..', '..', 'db', 'init.sql'), 'utf8');
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await pool.query(schema);
  return pool;
}

export async function resetTables(pool: Pool) {
  await pool.query('TRUNCATE conflicts, uploads, records RESTART IDENTITY CASCADE');
}
