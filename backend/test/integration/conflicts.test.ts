import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listPendingConflicts } from '../../src/conflicts/list';
import { resolveConflict } from '../../src/conflicts/resolve';
import type { Emit, ServerToClientEvents } from '../../src/events';
import type { RecordData } from '../../src/records/types';
import { createUploadService, type UploadService } from '../../src/uploads/service';
import { csvOf, range, record } from '../helpers';
import { createTestPool, resetTables } from './db';

type Sent = { event: keyof ServerToClientEvents; payload: unknown };

let pool: Pool;
let sent: Sent[];
let uploads: UploadService;

const emit: Emit = (event, ...args) => {
  sent.push({ event, payload: args[0] });
};

async function upload(records: RecordData[], filename = 'test.csv') {
  const { upload, done } = await uploads.accept(filename, csvOf(records));
  await done;
  return upload.uploadId;
}

async function storedRecord(id: number) {
  const { rows } = await pool.query('SELECT id, post_id AS "postId", name, email, body, version FROM records WHERE id = $1', [id]);
  return rows[0];
}

async function conflictStatus(id: number) {
  const { rows } = await pool.query('SELECT status, resolved_at FROM conflicts WHERE id = $1', [id]);
  return rows[0];
}

const resolve = (id: number, keep: 'existing' | 'incoming') => resolveConflict(pool, emit, id, keep);

beforeAll(async () => {
  pool = await createTestPool();
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  await resetTables(pool);
  sent = [];
  uploads = createUploadService(pool, emit, 10);
  // Start every test with records 1-5 saved, then clear the events that caused.
  await upload(range(1, 5).map((id) => record(id)), 'original.csv');
  sent = [];
});

describe('listPendingConflicts (real Postgres)', () => {
  it('is empty when there are no conflicts', async () => {
    expect(await listPendingConflicts(pool)).toEqual({ items: [], total: 0 });
  });

  it('shows both versions, the upload filename and which fields differ', async () => {
    const uploadId = await upload([record(2, { name: 'new name', body: 'new body' })], 'tab-b.csv');

    const { items, total } = await listPendingConflicts(pool);
    expect(total).toBe(1);
    expect(items[0]).toMatchObject({
      recordId: 2,
      uploadId,
      filename: 'tab-b.csv',
      existing: record(2),
      incoming: record(2, { name: 'new name', body: 'new body' }),
      changedFields: ['name', 'body'],
      existingVersion: 1,
      currentVersion: 1,
    });
  });

  it('lists oldest first and leaves out resolved conflicts', async () => {
    await upload([record(4, { name: 'first' })], 'a.csv');
    await upload([record(1, { name: 'second' })], 'b.csv');
    await upload([record(2, { name: 'third' })], 'c.csv');

    const before = await listPendingConflicts(pool);
    expect(before.items.map((c) => c.filename)).toEqual(['a.csv', 'b.csv', 'c.csv']);

    await resolve(before.items[1].conflictId, 'existing');
    const after = await listPendingConflicts(pool);
    expect(after.items.map((c) => c.filename)).toEqual(['a.csv', 'c.csv']);
  });
});

describe('resolveConflict (real Postgres)', () => {
  async function oneConflict(overrides: Partial<RecordData> = { name: 'incoming name' }) {
    await upload([record(3, overrides)], 'tab-b.csv');
    sent = [];
    return (await listPendingConflicts(pool)).items[0].conflictId;
  }

  it('"use incoming" overwrites the record and bumps its version', async () => {
    const id = await oneConflict({ name: 'incoming name', email: 'new@example.com' });

    const result = await resolve(id, 'incoming');

    expect(result).toMatchObject({ kind: 'resolved', status: 'kept_incoming', record: { name: 'incoming name', version: 2 } });
    expect(await storedRecord(3)).toMatchObject({ name: 'incoming name', email: 'new@example.com', version: 2 });
    expect(await conflictStatus(id)).toMatchObject({ status: 'kept_incoming', resolved_at: expect.any(Date) });
  });

  it('"keep current" leaves the record and its version untouched', async () => {
    const id = await oneConflict();

    const result = await resolve(id, 'existing');

    expect(result).toMatchObject({ kind: 'resolved', status: 'kept_existing', record: { ...record(3), version: 1 } });
    expect(await storedRecord(3)).toMatchObject({ name: record(3).name, version: 1 });
    expect(await conflictStatus(id)).toMatchObject({ status: 'kept_existing' });
  });

  it('only touches the one record', async () => {
    const id = await oneConflict();
    await resolve(id, 'incoming');
    for (const other of [1, 2, 4, 5]) {
      expect(await storedRecord(other)).toMatchObject({ ...record(other), version: 1 });
    }
  });

  it('tells every tab after saving: resolved, conflicts changed and records changed', async () => {
    const id = await oneConflict();
    await resolve(id, 'incoming');
    expect(sent).toEqual([
      { event: 'conflict:resolved', payload: { conflictId: id, recordId: 3, status: 'kept_incoming' } },
      { event: 'conflicts:changed', payload: {} },
      { event: 'records:changed', payload: {} },
    ]);
  });

  it('does not send records:changed when the record was kept as is', async () => {
    const id = await oneConflict();
    await resolve(id, 'existing');
    expect(sent.map((s) => s.event)).toEqual(['conflict:resolved', 'conflicts:changed']);
  });

  it('returns not_found for an unknown conflict and sends nothing', async () => {
    expect(await resolve(999, 'incoming')).toEqual({ kind: 'not_found' });
    expect(sent).toEqual([]);
  });

  it('returns already_resolved on a second attempt and changes nothing', async () => {
    const id = await oneConflict();
    await resolve(id, 'existing');
    sent = [];

    expect(await resolve(id, 'incoming')).toEqual({ kind: 'already_resolved', status: 'kept_existing' });
    expect(await storedRecord(3)).toMatchObject({ name: record(3).name, version: 1 });
    expect(sent).toEqual([]);
  });

  it('two tabs clicking at the same moment: exactly one wins', async () => {
    const id = await oneConflict();

    const results = await Promise.all([resolve(id, 'incoming'), resolve(id, 'existing')]);

    const winner = results.find((r) => r.kind === 'resolved');
    const loser = results.find((r) => r.kind === 'already_resolved');
    expect(winner).toBeDefined();
    expect(loser).toMatchObject({ status: winner!.kind === 'resolved' ? winner!.status : '' });

    // The record matches whatever the winner chose, and was changed at most once.
    const expected = winner!.kind === 'resolved' && winner!.status === 'kept_incoming'
      ? { name: 'incoming name', version: 2 }
      : { name: record(3).name, version: 1 };
    expect(await storedRecord(3)).toMatchObject(expected);
    expect(sent.filter((s) => s.event === 'conflict:resolved')).toHaveLength(1);
  });

  it('many tabs clicking at once still gives exactly one winner', async () => {
    const id = await oneConflict();
    const results = await Promise.all(
      range(1, 8).map((i) => resolve(id, i % 2 ? 'incoming' : 'existing')),
    );
    expect(results.filter((r) => r.kind === 'resolved')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'already_resolved')).toHaveLength(7);
    expect((await storedRecord(3)).version).toBeLessThanOrEqual(2);
  });
});

describe('two conflicting uploads of the same record (the demo scenario)', () => {
  async function twoTabsUpload() {
    // Tab A and Tab B upload different changes to record 3 at the same time.
    await Promise.all([
      upload([record(3, { name: 'from tab A' })], 'tab-a.csv'),
      upload([record(3, { name: 'from tab B' })], 'tab-b.csv'),
    ]);
    const { items } = await listPendingConflicts(pool);
    sent = [];
    return items;
  }

  it('creates one conflict per upload, both compared against the saved record', async () => {
    const items = await twoTabsUpload();
    expect(items).toHaveLength(2);
    expect(items.map((c) => c.incoming.name).sort()).toEqual(['from tab A', 'from tab B']);
    for (const c of items) {
      expect(c.existing).toEqual(record(3));
      expect(c.existingVersion).toBe(1);
    }
  });

  it('after one is applied, the other is stale: refreshed instead of silently overwriting', async () => {
    const [first, second] = await twoTabsUpload();

    await resolve(first.conflictId, 'incoming');
    sent = [];
    const result = await resolve(second.conflictId, 'incoming');

    // The record still has the first choice; nothing was overwritten.
    expect(result.kind).toBe('stale');
    expect(await storedRecord(3)).toMatchObject({ name: first.incoming.name, version: 2 });

    // The comparison now shows the real current data.
    if (result.kind !== 'stale') throw new Error('expected stale');
    expect(result.conflict).toMatchObject({
      conflictId: second.conflictId,
      existing: { name: first.incoming.name },
      incoming: { name: second.incoming.name },
      changedFields: ['name'],
      existingVersion: 2,
      currentVersion: 2,
    });
    expect(sent).toEqual([{ event: 'conflicts:changed', payload: {} }]);

    // The refresh was saved, so the list shows it too.
    const { items } = await listPendingConflicts(pool);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ existing: { name: first.incoming.name }, existingVersion: 2 });
  });

  it('after the refresh, the user can choose again and it applies', async () => {
    const [first, second] = await twoTabsUpload();
    await resolve(first.conflictId, 'incoming');
    await resolve(second.conflictId, 'incoming'); // stale + refresh

    const result = await resolve(second.conflictId, 'incoming');

    expect(result).toMatchObject({ kind: 'resolved', record: { name: second.incoming.name, version: 3 } });
    expect(await listPendingConflicts(pool)).toEqual({ items: [], total: 0 });
  });

  it('keeping the current version on the first conflict does not make the second stale', async () => {
    const [first, second] = await twoTabsUpload();
    await resolve(first.conflictId, 'existing');

    const result = await resolve(second.conflictId, 'incoming');

    expect(result).toMatchObject({ kind: 'resolved', record: { name: second.incoming.name, version: 2 } });
  });

  it('both tabs resolving different conflicts on the same record at once: no lost update', async () => {
    const [first, second] = await twoTabsUpload();

    const results = await Promise.all([resolve(first.conflictId, 'incoming'), resolve(second.conflictId, 'incoming')]);

    // One applies; the other waited for the record lock, then saw a newer version.
    expect(results.map((r) => r.kind).sort()).toEqual(['resolved', 'stale']);
    expect((await storedRecord(3)).version).toBe(2);
  });
});

describe('database rules (CHECK constraints)', () => {
  it('rejects a status that is not one of the allowed values', async () => {
    await upload([record(3, { name: 'changed' })], 'tab-b.csv');
    await expect(pool.query(`UPDATE conflicts SET status = 'deleted'`)).rejects.toThrow(/check constraint/);
    await expect(pool.query(`UPDATE uploads SET status = 'done'`)).rejects.toThrow(/check constraint/);
  });

  it('keeps resolved_at in step with the status', async () => {
    await upload([record(3, { name: 'changed' })], 'tab-b.csv');
    // Resolved without a time, or pending with a time: both refused.
    await expect(pool.query(`UPDATE conflicts SET status = 'kept_existing'`)).rejects.toThrow(/conflicts_resolved_at_matches_status/);
    await expect(pool.query(`UPDATE conflicts SET resolved_at = now()`)).rejects.toThrow(/conflicts_resolved_at_matches_status/);
  });
});
