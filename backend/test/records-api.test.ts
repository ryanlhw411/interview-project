import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import type { Db } from '../src/db';
import type { RecordPage } from '../src/records/list';
import type { UploadService } from '../src/uploads/service';

const page: RecordPage = {
  items: [
    {
      id: 1,
      postId: 1,
      name: 'id labore ex et quam laborum',
      email: 'Eliseo@gardner.biz',
      body: 'laudantium',
      version: 1,
      updatedAt: '2026-12-02T00:00:00.000Z',
      pendingConflicts: 0,
    },
  ],
  page: 1,
  pageSize: 20,
  total: 1,
  totalPages: 1,
  q: '',
};

function setup(list: () => Promise<RecordPage> = async () => page) {
  const records = { list: vi.fn(list) };
  const db = { query: async () => ({ rows: [] }) } as unknown as Db;
  const conflicts = { list: vi.fn(), resolve: vi.fn() };
  return { app: createApp({ db, uploads: {} as UploadService, records, conflicts }), records };
}

describe('GET /api/records', () => {
  it('returns a page of records using default paging', async () => {
    const { app, records } = setup();
    const res = await request(app).get('/api/records');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(page);
    expect(records.list).toHaveBeenCalledWith({ page: 1, pageSize: 20, q: '' });
  });

  it('passes page, pageSize and search through', async () => {
    const { app, records } = setup();
    await request(app).get('/api/records').query({ page: '2', pageSize: '50', q: ' gardner ' });
    expect(records.list).toHaveBeenCalledWith({ page: 2, pageSize: 50, q: 'gardner' });
  });

  it('decodes special characters in the search term', async () => {
    const { app, records } = setup();
    await request(app).get('/api/records?q=50%25%20off%20%26%20more');
    expect(records.list).toHaveBeenCalledWith(expect.objectContaining({ q: '50% off & more' }));
  });

  it.each([
    ['page=0', /page must be between 1/],
    ['pageSize=1000', /pageSize must be between 1 and 100/],
    ['page=abc', /positive whole number/],
    ['page=1&page=2', /given once/],
  ])('returns 400 for %s', async (query, message) => {
    const { app, records } = setup();
    const res = await request(app).get(`/api/records?${query}`);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(message);
    expect(records.list).not.toHaveBeenCalled();
  });

  it('returns 500 without details when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = setup(async () => {
      throw new Error('relation "records" does not exist');
    });
    const res = await request(app).get('/api/records');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/relation/);
  });
});
