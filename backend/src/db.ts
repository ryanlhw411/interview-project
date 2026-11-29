import { Pool, type PoolClient } from 'pg';

export function createPool(connectionString = process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/app') {
  return new Pool({ connectionString });
}

/** Minimal interface the routes need from the database, so tests can pass a fake. */
export interface Db {
  query: Pool['query'];
}

/** Postgres error codes that mean "safe to retry the whole transaction". */
const RETRYABLE = new Set(['40P01' /* deadlock_detected */, '40001' /* serialization_failure */]);

/**
 * Runs `fn` inside BEGIN/COMMIT on one connection, rolling back on error.
 * Retries a few times if Postgres aborts the transaction because of a deadlock,
 * which can happen when two uploads touch the same rows at once.
 */
export async function withTransaction<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
  attempts = 3,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      const code = (err as { code?: string }).code;
      if (attempt < attempts && code && RETRYABLE.has(code)) continue;
      throw err;
    } finally {
      client.release();
    }
  }
}
