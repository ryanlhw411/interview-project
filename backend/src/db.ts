import { Pool } from 'pg';

export const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ?? 'postgres://app:app@localhost:5432/app',
});

/** Minimal interface the app needs from the database, so tests can pass a fake. */
export interface Db {
  query: Pool['query'];
}
