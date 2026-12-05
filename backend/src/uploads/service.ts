import type { Pool, PoolClient } from 'pg';
import { parseCsv } from '../csv/parse';
import { validateRows, type RowError, type ValidRow } from '../csv/validate';
import { withTransaction } from '../db';
import type { Emit, UploadState, UploadStatus } from '../events';
import { changedFields, type RecordData } from '../records/types';

export const BATCH_SIZE = 100;
export const MAX_STORED_ERRORS = 200;

export interface AcceptedUpload {
  upload: UploadStatus;
  done: Promise<void>;
}

export interface UploadService {
  accept(filename: string, content: Buffer): Promise<AcceptedUpload>;
  get(uploadId: number): Promise<UploadStatus | null>;
}

export function createUploadService(pool: Pool, emit: Emit, batchSize = BATCH_SIZE): UploadService {
  return {
    async accept(filename, content) {
      const { valid, errors, invalidRows } = validateRows(parseCsv(content));

      const upload = await insertUpload(pool, {
        filename,
        totalRows: valid.length + invalidRows,
        validRows: valid.length,
        invalid: invalidRows,
        errors: errors.slice(0, MAX_STORED_ERRORS),
      });

      const done = processUpload(pool, upload.uploadId, valid, emit, batchSize);
      return { upload, done };
    },

    get: (uploadId) => getUpload(pool, uploadId),
  };
}

export async function processUpload(
  pool: Pool,
  uploadId: number,
  rows: ValidRow[],
  emit: Emit,
  batchSize = BATCH_SIZE,
): Promise<void> {
  const sorted = [...rows].sort((a, b) => a.id - b.id);
  let status: UploadState = 'completed';

  try {
    let processed = 0;
    for (let i = 0; i < sorted.length; i += batchSize) {
      const batch = sorted.slice(i, i + batchSize);
      await withTransaction(pool, (client) => processBatch(client, uploadId, batch));
      processed += batch.length;
      emit('upload:progress', { uploadId, processed, total: sorted.length });
    }
  } catch (err) {
    console.error(`Upload ${uploadId} failed:`, err);
    status = 'failed';
  }

  try {
    const final = await finishUpload(pool, uploadId, status);
    emit('upload:finished', final);
    if (final.inserted > 0) emit('records:changed', { uploadId });
    if (final.conflicts > 0) emit('conflicts:changed', { uploadId });
  } catch (err) {
    console.error(`Could not mark upload ${uploadId} as ${status}:`, err);
  }
}

interface DbRecordRow {
  id: number;
  post_id: number;
  name: string;
  email: string;
  body: string;
  version: number;
}

async function processBatch(client: PoolClient, uploadId: number, batch: ValidRow[]) {
  const inserted = await client.query<{ id: number }>(
    `INSERT INTO records (id, post_id, name, email, body)
     SELECT * FROM unnest($1::int[], $2::int[], $3::text[], $4::text[], $5::text[])
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [
      batch.map((r) => r.id),
      batch.map((r) => r.postId),
      batch.map((r) => r.name),
      batch.map((r) => r.email),
      batch.map((r) => r.body),
    ],
  );
  const insertedIds = new Set(inserted.rows.map((r) => r.id));
  const existingRows = batch.filter((r) => !insertedIds.has(r.id));

  let unchanged = 0;
  let conflicts = 0;

  if (existingRows.length > 0) {
    const ids = existingRows.map((r) => r.id);

    const current = await client.query<DbRecordRow>(
      `SELECT id, post_id, name, email, body, version
         FROM records WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`,
      [ids],
    );
    const currentById = new Map(current.rows.map((r) => [r.id, r]));

    const pending = await client.query<{ record_id: number; incoming_data: RecordData }>(
      `SELECT record_id, incoming_data FROM conflicts
        WHERE status = 'pending' AND record_id = ANY($1::int[])`,
      [ids],
    );

    for (const row of existingRows) {
      const stored = currentById.get(row.id)!;
      const existing = fromDb(stored);
      const incoming = toRecordData(row);

      if (changedFields(existing, incoming).length === 0) {
        unchanged++;
        continue;
      }

      conflicts++;
      const alreadyPending = pending.rows.some(
        (p) => p.record_id === row.id && changedFields(p.incoming_data, incoming).length === 0,
      );
      if (alreadyPending) continue;

      await client.query(
        `INSERT INTO conflicts (record_id, upload_id, existing_data, existing_version, incoming_data)
         VALUES ($1, $2, $3, $4, $5)`,
        [row.id, uploadId, existing, stored.version, incoming],
      );
    }
  }

  await client.query(
    `UPDATE uploads
        SET processed = processed + $2, inserted = inserted + $3,
            unchanged = unchanged + $4, conflicts = conflicts + $5
      WHERE id = $1`,
    [uploadId, batch.length, insertedIds.size, unchanged, conflicts],
  );
}

const UPLOAD_COLUMNS = `id, filename, status, total_rows, valid_rows, processed, inserted,
  unchanged, conflicts, invalid, errors, created_at`;

interface DbUploadRow {
  id: number;
  filename: string;
  status: UploadState;
  total_rows: number;
  valid_rows: number;
  processed: number;
  inserted: number;
  unchanged: number;
  conflicts: number;
  invalid: number;
  errors: RowError[];
  created_at: Date;
}

async function insertUpload(
  pool: Pool,
  u: { filename: string; totalRows: number; validRows: number; invalid: number; errors: RowError[] },
): Promise<UploadStatus> {
  const result = await pool.query<DbUploadRow>(
    `INSERT INTO uploads (filename, total_rows, valid_rows, invalid, errors)
     VALUES ($1, $2, $3, $4, $5) RETURNING ${UPLOAD_COLUMNS}`,
    [u.filename, u.totalRows, u.validRows, u.invalid, JSON.stringify(u.errors)],
  );
  return toStatus(result.rows[0]);
}

async function finishUpload(pool: Pool, uploadId: number, status: UploadState): Promise<UploadStatus> {
  const result = await pool.query<DbUploadRow>(
    `UPDATE uploads SET status = $2, finished_at = now() WHERE id = $1 RETURNING ${UPLOAD_COLUMNS}`,
    [uploadId, status],
  );
  return toStatus(result.rows[0]);
}

export async function getUpload(pool: Pool, uploadId: number): Promise<UploadStatus | null> {
  const result = await pool.query<DbUploadRow>(`SELECT ${UPLOAD_COLUMNS} FROM uploads WHERE id = $1`, [uploadId]);
  return result.rows[0] ? toStatus(result.rows[0]) : null;
}

function toStatus(r: DbUploadRow): UploadStatus {
  return {
    uploadId: r.id,
    filename: r.filename,
    status: r.status,
    totalRows: r.total_rows,
    validRows: r.valid_rows,
    processed: r.processed,
    inserted: r.inserted,
    unchanged: r.unchanged,
    conflicts: r.conflicts,
    invalid: r.invalid,
    errors: r.errors,
    createdAt: r.created_at.toISOString(),
  };
}

function fromDb(r: DbRecordRow): RecordData {
  return { id: r.id, postId: r.post_id, name: r.name, email: r.email, body: r.body };
}

function toRecordData(r: ValidRow): RecordData {
  return { id: r.id, postId: r.postId, name: r.name, email: r.email, body: r.body };
}
