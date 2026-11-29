import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CsvFileError } from '../../src/csv/parse';
import type { Emit, ServerToClientEvents } from '../../src/events';
import type { RecordData } from '../../src/records/types';
import { createUploadService, type UploadService } from '../../src/uploads/service';
import { csvOf, range, record } from '../helpers';
import { createTestPool, resetTables } from './db';

type Sent = { event: keyof ServerToClientEvents; payload: unknown };

let pool: Pool;
let sent: Sent[];
let service: UploadService;

const emit: Emit = (event, ...args) => {
  sent.push({ event, payload: args[0] });
};

/** Uploads records and waits for background processing to finish. */
async function upload(records: RecordData[], filename = 'test.csv') {
  const { upload, done } = await service.accept(filename, csvOf(records));
  await done;
  return (await service.get(upload.uploadId))!;
}

async function storedRecords() {
  const { rows } = await pool.query('SELECT id, post_id, name, email, body FROM records ORDER BY id');
  return rows;
}

async function pendingConflicts() {
  const { rows } = await pool.query(
    `SELECT record_id, upload_id, existing_data, existing_version, incoming_data
       FROM conflicts WHERE status = 'pending' ORDER BY record_id, id`,
  );
  return rows;
}

beforeAll(async () => {
  pool = await createTestPool();
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  await resetTables(pool);
  sent = [];
  service = createUploadService(pool, emit, 10);
});

describe('upload processing (real Postgres)', () => {
  it('inserts new records and reports progress batch by batch', async () => {
    const result = await upload(range(1, 25).map((id) => record(id)));

    expect(result).toMatchObject({
      status: 'completed',
      totalRows: 25,
      validRows: 25,
      processed: 25,
      inserted: 25,
      unchanged: 0,
      conflicts: 0,
      invalid: 0,
    });
    expect(await storedRecords()).toHaveLength(25);

    const progress = sent.filter((s) => s.event === 'upload:progress').map((s) => s.payload);
    expect(progress).toEqual([
      { uploadId: result.uploadId, processed: 10, total: 25 },
      { uploadId: result.uploadId, processed: 20, total: 25 },
      { uploadId: result.uploadId, processed: 25, total: 25 },
    ]);
    expect(sent.map((s) => s.event).slice(-2)).toEqual(['upload:finished', 'records:changed']);
  });

  it('marks identical re-uploads as unchanged and creates no conflicts', async () => {
    const records = range(1, 5).map((id) => record(id));
    await upload(records);
    sent = [];

    const second = await upload(records);
    expect(second).toMatchObject({ inserted: 0, unchanged: 5, conflicts: 0 });
    expect(await pendingConflicts()).toEqual([]);
    expect(sent.map((s) => s.event)).not.toContain('records:changed');
  });

  it('records a conflict for changed rows and leaves the stored record untouched', async () => {
    await upload([record(1), record(2), record(3)]);
    const second = await upload([record(1), record(2, { name: 'changed name' }), record(4)]);

    expect(second).toMatchObject({ inserted: 1, unchanged: 1, conflicts: 1 });
    expect((await storedRecords()).find((r) => r.id === 2).name).toBe('name 2');
    expect(await pendingConflicts()).toEqual([
      {
        record_id: 2,
        upload_id: second.uploadId,
        existing_data: record(2),
        existing_version: 1,
        incoming_data: record(2, { name: 'changed name' }),
      },
    ]);
    expect(sent.map((s) => s.event)).toContain('conflicts:changed');
  });

  it('does not duplicate a pending conflict when the same change is uploaded twice', async () => {
    await upload([record(1)]);
    await upload([record(1, { body: 'v2' })]);
    const third = await upload([record(1, { body: 'v2' })]);

    expect(third.conflicts).toBe(1);
    expect(await pendingConflicts()).toHaveLength(1);
  });

  it('records a second conflict when a different change arrives for the same record', async () => {
    await upload([record(1)]);
    await upload([record(1, { body: 'v2' })]);
    await upload([record(1, { body: 'v3' })]);

    const conflicts = await pendingConflicts();
    expect(conflicts.map((c) => c.incoming_data.body)).toEqual(['v2', 'v3']);
  });

  it('stores validation errors and only processes the valid rows', async () => {
    const csv = Buffer.from(
      'postId,id,name,email,body\n' +
        '1,1,a,a@b.com,x\n' +
        '1,two,b,b@b.com,y\n' +
        '1,3,c,not-an-email,z\n' +
        '1,1,dup,d@b.com,w\n' +
        '1,5,e,e@b.com,v\n',
    );
    const { upload: accepted, done } = await service.accept('mixed.csv', csv);
    expect(accepted).toMatchObject({ status: 'processing', totalRows: 5, validRows: 2, invalid: 3 });
    expect(accepted.errors.map((e) => e.line)).toEqual([3, 4, 5]);

    await done;
    const result = (await service.get(accepted.uploadId))!;
    expect(result).toMatchObject({ status: 'completed', inserted: 2, invalid: 3 });
    expect((await storedRecords()).map((r) => r.id)).toEqual([1, 5]);
  });

  it('completes immediately when every row is invalid', async () => {
    const { upload: accepted, done } = await service.accept(
      'bad.csv',
      Buffer.from('postId,id,name,email,body\n1,x,a,a@b.com,x\n'),
    );
    await done;
    const result = (await service.get(accepted.uploadId))!;
    expect(result).toMatchObject({ status: 'completed', validRows: 0, invalid: 1, inserted: 0 });
    expect(await storedRecords()).toEqual([]);
  });

  it('rejects an unusable file without creating an upload', async () => {
    await expect(service.accept('empty.csv', Buffer.from(''))).rejects.toThrow(CsvFileError);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM uploads');
    expect(rows[0].n).toBe(0);
  });

  it('returns null for an unknown upload id', async () => {
    expect(await service.get(12345)).toBeNull();
  });

  it('handles two overlapping uploads at the same time without losing or duplicating data', async () => {
    // A: ids 1-60 named "A"; B: ids 31-90 named "B" (reverse order in the file).
    // Overlap 31-60: whichever upload writes an id first inserts it; the other gets a conflict.
    const a = range(1, 60).map((id) => record(id, { name: 'A' }));
    const b = range(31, 90).reverse().map((id) => record(id, { name: 'B' }));

    const [ua, ub] = await Promise.all([service.accept('a.csv', csvOf(a)), service.accept('b.csv', csvOf(b))]);
    await Promise.all([ua.done, ub.done]);
    const [ra, rb] = await Promise.all([service.get(ua.upload.uploadId), service.get(ub.upload.uploadId)]);

    expect(ra!.status).toBe('completed');
    expect(rb!.status).toBe('completed');

    // Every id stored exactly once.
    const stored = await storedRecords();
    expect(stored.map((r) => r.id)).toEqual(range(1, 90));

    // Each overlapping id was inserted by one upload and is a conflict for the other.
    expect(ra!.inserted + rb!.inserted).toBe(90);
    expect(ra!.conflicts + rb!.conflicts).toBe(30);

    const conflicts = await pendingConflicts();
    expect(conflicts.map((c) => c.record_id)).toEqual(range(31, 60));
    for (const c of conflicts) {
      const storedName = stored.find((r) => r.id === c.record_id).name;
      // The conflict always compares what's stored against the other upload's version.
      expect(c.existing_data.name).toBe(storedName);
      expect(c.incoming_data.name).toBe(storedName === 'A' ? 'B' : 'A');
    }
  });
});
