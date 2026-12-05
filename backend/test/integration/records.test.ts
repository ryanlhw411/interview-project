import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { listRecords } from '../../src/records/list';
import type { RecordData } from '../../src/records/types';
import { range, record } from '../helpers';
import { createTestPool, resetTables } from './db';

let pool: Pool;

async function insert(records: RecordData[]) {
  await pool.query(
    `INSERT INTO records (id, post_id, name, email, body)
     SELECT * FROM unnest($1::int[], $2::int[], $3::text[], $4::text[], $5::text[])`,
    [
      records.map((r) => r.id),
      records.map((r) => r.postId),
      records.map((r) => r.name),
      records.map((r) => r.email),
      records.map((r) => r.body),
    ],
  );
}

const list = (page: number, pageSize: number, q = '') => listRecords(pool, { page, pageSize, q });
const ids = (result: Awaited<ReturnType<typeof list>>) => result.items.map((r) => r.id);

beforeAll(async () => {
  pool = await createTestPool();
});

afterAll(async () => {
  await pool?.end();
});

beforeEach(async () => {
  await resetTables(pool);
});

describe('listRecords (real Postgres)', () => {
  describe('paging', () => {
    beforeEach(async () => {
      // Inserted out of order to prove results are sorted by id.
      await insert([...range(26, 45), ...range(1, 25)].map((id) => record(id)));
    });

    it('returns the first page in id order with totals', async () => {
      const result = await list(1, 10);
      expect(ids(result)).toEqual(range(1, 10));
      expect(result).toMatchObject({ page: 1, pageSize: 10, total: 45, totalPages: 5, q: '' });
    });

    it('returns a middle page', async () => {
      expect(ids(await list(3, 10))).toEqual(range(21, 30));
    });

    it('returns a partial last page', async () => {
      expect(ids(await list(5, 10))).toEqual(range(41, 45));
    });

    it('returns an empty list (with the real totals) for a page past the end', async () => {
      const result = await list(6, 10);
      expect(result.items).toEqual([]);
      expect(result).toMatchObject({ total: 45, totalPages: 5 });
    });

    it('fits everything on one page when pageSize is large enough', async () => {
      const result = await list(1, 100);
      expect(result.items).toHaveLength(45);
      expect(result.totalPages).toBe(1);
    });

    it('maps database columns to the API shape', async () => {
      const [first] = (await list(1, 1)).items;
      expect(first).toEqual({
        ...record(1),
        version: 1,
        updatedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        pendingConflicts: 0,
      });
    });
  });

  it('reports one page (with zero total) when there are no records', async () => {
    const result = await list(1, 20);
    expect(result).toMatchObject({ items: [], total: 0, totalPages: 1 });
  });

  describe('search', () => {
    beforeEach(async () => {
      await insert([
        record(1, { postId: 1, name: 'id labore ex et quam laborum', email: 'Eliseo@gardner.biz', body: 'laudantium enim' }),
        record(2, { postId: 1, name: 'quo vero reiciendis', email: 'Jayne_Kuhic@sydney.com', body: 'est natus enim' }),
        record(3, { postId: 1, name: 'odio adipisci rerum', email: 'Nikita@garfield.biz', body: 'quia molestiae' }),
        record(4, { postId: 2, name: 'discount 50% today', email: 'deals@shop.com', body: 'big sale' }),
        record(5, { postId: 2, name: 'plain text', email: 'a@b.com', body: 'line one\\nline two' }),
        record(42, { postId: 9, name: 'the answer', email: 'deep@thought.org', body: 'forty two' }),
      ]);
    });

    it('matches the name', async () => {
      expect(ids(await list(1, 20, 'labore'))).toEqual([1]);
    });

    it('matches the email', async () => {
      expect(ids(await list(1, 20, 'garfield'))).toEqual([3]);
    });

    it('matches the body', async () => {
      expect(ids(await list(1, 20, 'molestiae'))).toEqual([3]);
    });

    it('matches across fields and rows, in id order', async () => {
      expect(ids(await list(1, 20, 'enim'))).toEqual([1, 2]);
    });

    it('ignores letter case', async () => {
      expect(ids(await list(1, 20, 'ELISEO'))).toEqual([1]);
    });

    it('matches part of a word', async () => {
      expect(ids(await list(1, 20, 'lab'))).toEqual([1]);
    });

    it('treats % as a literal character, not a wildcard', async () => {
      expect(ids(await list(1, 20, '50%'))).toEqual([4]);
      expect(ids(await list(1, 20, '%'))).toEqual([4]);
    });

    it('treats _ as a literal character, not a wildcard', async () => {
      expect(ids(await list(1, 20, '_'))).toEqual([2]);
    });

    it('can find the literal \\n sequence stored in bodies', async () => {
      expect(ids(await list(1, 20, 'one\\nline'))).toEqual([5]);
    });

    it('matches a whole number against id and postId exactly', async () => {
      expect(ids(await list(1, 20, '42'))).toEqual([42]);
      expect(ids(await list(1, 20, '9'))).toEqual([42]); // postId 9
      expect(ids(await list(1, 20, '2'))).toEqual([2, 4, 5]); // id 2, postId 2
    });

    it('does not fail on a number too large for an id', async () => {
      expect(ids(await list(1, 20, '99999999999999'))).toEqual([]);
    });

    it('returns no rows and a zero total when nothing matches', async () => {
      const result = await list(1, 20, 'zzzz-not-there');
      expect(result).toMatchObject({ items: [], total: 0, totalPages: 1, q: 'zzzz-not-there' });
    });

    it('counts and pages the matching rows only', async () => {
      const result = await list(2, 1, 'enim');
      expect(ids(result)).toEqual([2]);
      expect(result).toMatchObject({ total: 2, totalPages: 2 });
    });

    it('is not affected by SQL in the search term', async () => {
      expect(ids(await list(1, 20, "'; DROP TABLE records; --"))).toEqual([]);
      expect((await list(1, 20)).total).toBe(6);
    });
  });

  it('counts pending conflicts per record, ignoring resolved ones', async () => {
    await insert([record(1), record(2)]);
    const { rows } = await pool.query(`INSERT INTO uploads (filename) VALUES ('x.csv') RETURNING id`);
    const uploadId = rows[0].id;
    const conflict = (recordId: number, status: string) =>
      pool.query(
        `INSERT INTO conflicts (record_id, upload_id, existing_data, existing_version, incoming_data, status, resolved_at)
         VALUES ($1, $2, '{}', 1, '{}', $3, CASE WHEN $3 = 'pending' THEN NULL ELSE now() END)`,
        [recordId, uploadId, status],
      );
    await conflict(1, 'pending');
    await conflict(1, 'pending');
    await conflict(2, 'kept_existing');

    const result = await list(1, 20);
    expect(result.items.map((r) => [r.id, r.pendingConflicts])).toEqual([
      [1, 2],
      [2, 0],
    ]);
  });
});
