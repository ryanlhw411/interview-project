import type { Pool } from 'pg';
import { withTransaction } from '../db';
import type { Emit } from '../events';
import type { RecordData } from '../records/types';
import { toConflictView, type ConflictView } from './list';

export type Keep = 'existing' | 'incoming';
export type ResolvedStatus = 'kept_existing' | 'kept_incoming';

export type ResolveResult =
  | {
      kind: 'resolved';
      conflictId: number;
      recordId: number;
      status: ResolvedStatus;
      record: RecordData & { version: number };
    }
  | { kind: 'not_found' }
  | { kind: 'already_resolved'; status: string }
  | { kind: 'stale'; conflict: ConflictView };

interface LockedConflict {
  id: number;
  record_id: number;
  upload_id: number;
  filename: string;
  status: string;
  existing_data: RecordData;
  incoming_data: RecordData;
  existing_version: number;
  created_at: Date;
}

interface LockedRecord {
  id: number;
  post_id: number;
  name: string;
  email: string;
  body: string;
  version: number;
}

export async function resolveConflict(
  pool: Pool,
  emit: Emit,
  conflictId: number,
  keep: Keep,
): Promise<ResolveResult> {
  const result = await withTransaction<ResolveResult>(pool, async (client) => {
    const conflictResult = await client.query<LockedConflict>(
      `SELECT c.id, c.record_id, c.upload_id, u.filename, c.status,
              c.existing_data, c.incoming_data, c.existing_version, c.created_at
         FROM conflicts c
         JOIN uploads u ON u.id = c.upload_id
        WHERE c.id = $1
          FOR UPDATE OF c`,
      [conflictId],
    );
    const conflict = conflictResult.rows[0];
    if (!conflict) return { kind: 'not_found' };
    if (conflict.status !== 'pending') return { kind: 'already_resolved', status: conflict.status };

    const recordResult = await client.query<LockedRecord>(
      `SELECT id, post_id, name, email, body, version
         FROM records WHERE id = $1 FOR UPDATE`,
      [conflict.record_id],
    );
    const record = recordResult.rows[0];

    if (record.version !== conflict.existing_version) {
      const current: RecordData = {
        id: record.id,
        postId: record.post_id,
        name: record.name,
        email: record.email,
        body: record.body,
      };
      await client.query(
        `UPDATE conflicts SET existing_data = $2, existing_version = $3 WHERE id = $1`,
        [conflict.id, current, record.version],
      );
      return {
        kind: 'stale',
        conflict: toConflictView({
          id: conflict.id,
          record_id: conflict.record_id,
          upload_id: conflict.upload_id,
          filename: conflict.filename,
          existing_data: current,
          incoming_data: conflict.incoming_data,
          existing_version: record.version,
          current_version: record.version,
          created_at: conflict.created_at,
        }),
      };
    }

    let saved = record;
    if (keep === 'incoming') {
      const incoming = conflict.incoming_data;
      const updated = await client.query<LockedRecord>(
        `UPDATE records
            SET post_id = $2, name = $3, email = $4, body = $5,
                version = version + 1, updated_at = now()
          WHERE id = $1
          RETURNING id, post_id, name, email, body, version`,
        [record.id, incoming.postId, incoming.name, incoming.email, incoming.body],
      );
      saved = updated.rows[0];
    }

    const status: ResolvedStatus = keep === 'incoming' ? 'kept_incoming' : 'kept_existing';
    await client.query(`UPDATE conflicts SET status = $2, resolved_at = now() WHERE id = $1`, [
      conflict.id,
      status,
    ]);

    return {
      kind: 'resolved',
      conflictId: conflict.id,
      recordId: record.id,
      status,
      record: {
        id: saved.id,
        postId: saved.post_id,
        name: saved.name,
        email: saved.email,
        body: saved.body,
        version: saved.version,
      },
    };
  });

  if (result.kind === 'resolved') {
    emit('conflict:resolved', { conflictId: result.conflictId, recordId: result.recordId, status: result.status });
    emit('conflicts:changed', {});
    if (result.status === 'kept_incoming') emit('records:changed', {});
  } else if (result.kind === 'stale') {
    emit('conflicts:changed', {});
  }

  return result;
}
