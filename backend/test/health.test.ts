import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp, type ConflictsService, type RecordsService } from '../src/app';
import type { Db } from '../src/db';
import type { UploadService } from '../src/uploads/service';

const fakeDb = (ok: boolean): Db =>
  ({
    query: async () => {
      if (!ok) throw new Error('connection refused');
      return { rows: [] };
    },
  }) as unknown as Db;

const uploads = {} as UploadService;
const records = {} as RecordsService;
const conflicts = {} as ConflictsService;

describe('GET /api/health', () => {
  it('returns 200 when the database is reachable', async () => {
    const res = await request(createApp({ db: fakeDb(true), uploads, records, conflicts })).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('returns 503 when the database is down', async () => {
    const res = await request(createApp({ db: fakeDb(false), uploads, records, conflicts })).get('/api/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'degraded', db: 'down' });
  });
});
