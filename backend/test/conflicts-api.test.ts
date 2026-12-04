import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp, type ConflictsService } from '../src/app';
import type { ConflictList, ConflictView } from '../src/conflicts/list';
import type { ResolveResult } from '../src/conflicts/resolve';
import type { Db } from '../src/db';
import type { UploadService } from '../src/uploads/service';
import { record } from './helpers';

const view: ConflictView = {
  conflictId: 7,
  recordId: 3,
  uploadId: 2,
  filename: 'tab-b.csv',
  existing: record(3),
  incoming: record(3, { name: 'changed name' }),
  changedFields: ['name'],
  existingVersion: 1,
  currentVersion: 1,
  createdAt: '2026-12-05T00:00:00.000Z',
};

function setup(overrides: Partial<ConflictsService> = {}) {
  const conflicts = {
    list: vi.fn(async (): Promise<ConflictList> => ({ items: [view], total: 1 })),
    resolve: vi.fn(
      async (): Promise<ResolveResult> => ({
        kind: 'resolved',
        conflictId: 7,
        recordId: 3,
        status: 'kept_incoming',
        record: { ...view.incoming, version: 2 },
      }),
    ),
    ...overrides,
  };
  const db = { query: async () => ({ rows: [] }) } as unknown as Db;
  const app = createApp({ db, uploads: {} as UploadService, records: { list: vi.fn() }, conflicts });
  return { app, conflicts };
}

describe('GET /api/conflicts', () => {
  it('returns the pending conflicts', async () => {
    const { app } = setup();
    const res = await request(app).get('/api/conflicts');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [view], total: 1 });
  });

  it('returns 500 without details when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = setup({
      list: async () => {
        throw new Error('relation "conflicts" does not exist');
      },
    });
    const res = await request(app).get('/api/conflicts');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/relation/);
  });
});

describe('POST /api/conflicts/:id/resolve', () => {
  it.each(['existing', 'incoming'] as const)('passes keep=%s to the service', async (keep) => {
    const { app, conflicts } = setup();
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep });
    expect(res.status).toBe(200);
    expect(conflicts.resolve).toHaveBeenCalledWith(7, keep);
  });

  it('returns the resolved record', async () => {
    const { app } = setup();
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep: 'incoming' });
    expect(res.body).toMatchObject({ kind: 'resolved', status: 'kept_incoming', record: { name: 'changed name', version: 2 } });
  });

  it.each(['0', '-1', 'abc', '1.5', '99999999999999999999'])('returns 400 for conflict id %s', async (id) => {
    const { app, conflicts } = setup();
    const res = await request(app).post(`/api/conflicts/${id}/resolve`).send({ keep: 'existing' });
    expect(res.status).toBe(400);
    expect(conflicts.resolve).not.toHaveBeenCalled();
  });

  it.each([
    ['missing keep', {}],
    ['unknown keep', { keep: 'both' }],
    ['wrong case', { keep: 'INCOMING' }],
    ['keep as a number', { keep: 1 }],
  ])('returns 400 for %s', async (_label, body) => {
    const { app, conflicts } = setup();
    const res = await request(app).post('/api/conflicts/7/resolve').send(body);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/keep must be/);
    expect(conflicts.resolve).not.toHaveBeenCalled();
  });

  it('returns 400 when there is no body at all', async () => {
    const { app } = setup();
    const res = await request(app).post('/api/conflicts/7/resolve');
    expect(res.status).toBe(400);
  });

  it('returns 404 when the conflict does not exist', async () => {
    const { app } = setup({ resolve: async () => ({ kind: 'not_found' }) });
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep: 'existing' });
    expect(res.status).toBe(404);
  });

  it('returns 409 already_resolved when someone else got there first', async () => {
    const { app } = setup({ resolve: async () => ({ kind: 'already_resolved', status: 'kept_existing' }) });
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep: 'incoming' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'already_resolved', status: 'kept_existing' });
  });

  it('returns 409 stale with the refreshed comparison', async () => {
    const refreshed = { ...view, existingVersion: 2, currentVersion: 2 };
    const { app } = setup({ resolve: async () => ({ kind: 'stale', conflict: refreshed }) });
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep: 'incoming' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ code: 'stale', conflict: refreshed });
  });

  it('returns 500 without details when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = setup({
      resolve: async () => {
        throw new Error('deadlock detected');
      },
    });
    const res = await request(app).post('/api/conflicts/7/resolve').send({ keep: 'incoming' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/deadlock/);
  });
});
