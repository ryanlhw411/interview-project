import { MAX_INT } from '../csv/validate';
import type { Db } from '../db';
import type { ListParams } from './listQuery';
import type { RecordData } from './types';

export interface RecordRow extends RecordData {
  version: number;
  updatedAt: string;
  /** Conflicts waiting for review on this record (shown as a badge in the list). */
  pendingConflicts: number;
}

export interface RecordPage {
  items: RecordRow[];
  page: number;
  pageSize: number;
  /** Number of records matching the search (all records when there is no search). */
  total: number;
  totalPages: number;
  q: string;
}

interface DbRow {
  id: number;
  post_id: number;
  name: string;
  email: string;
  body: string;
  version: number;
  updated_at: Date;
  pending_conflicts: number;
}

/**
 * One page of records, ordered by id, optionally filtered by a search term.
 *
 * Search is case-insensitive "contains" on name, email and body (fast thanks to
 * the trigram indexes in init.sql). If the term is a whole number it also matches
 * id and postId exactly, so typing "42" finds record 42.
 *
 * Paging uses LIMIT/OFFSET: simple, lets the user jump to any page, and fast at
 * this data size. (For millions of rows, keyset paging, "WHERE id > last seen id",
 * would be the next step.)
 */
export async function listRecords(db: Db, { page, pageSize, q }: ListParams): Promise<RecordPage> {
  const values: unknown[] = [];
  let where = '';

  if (q) {
    values.push(`%${escapeLike(q)}%`);
    const text = `$${values.length}`;
    const conditions = [`r.name ILIKE ${text}`, `r.email ILIKE ${text}`, `r.body ILIKE ${text}`];

    if (/^\d+$/.test(q) && Number(q) <= MAX_INT) {
      values.push(Number(q));
      const n = `$${values.length}`;
      conditions.push(`r.id = ${n}`, `r.post_id = ${n}`);
    }
    where = `WHERE ${conditions.join(' OR ')}`;
  }

  const [count, rows] = await Promise.all([
    db.query<{ total: number }>(`SELECT count(*)::int AS total FROM records r ${where}`, values),
    db.query<DbRow>(
      `SELECT r.id, r.post_id, r.name, r.email, r.body, r.version, r.updated_at,
              (SELECT count(*)::int FROM conflicts c
                WHERE c.record_id = r.id AND c.status = 'pending') AS pending_conflicts
         FROM records r
         ${where}
        ORDER BY r.id
        LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, pageSize, (page - 1) * pageSize],
    ),
  ]);

  const total = count.rows[0].total;
  return {
    items: rows.rows.map(toRecordRow),
    page,
    pageSize,
    total,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
    q,
  };
}

/**
 * In LIKE patterns, % and _ are wildcards. Escape them (and the escape character
 * itself) so searching for "50%" or "first_name" matches those exact characters.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

function toRecordRow(r: DbRow): RecordRow {
  return {
    id: r.id,
    postId: r.post_id,
    name: r.name,
    email: r.email,
    body: r.body,
    version: r.version,
    updatedAt: r.updated_at.toISOString(),
    pendingConflicts: r.pending_conflicts,
  };
}
