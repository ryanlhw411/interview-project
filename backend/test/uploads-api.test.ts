import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { CsvFileError } from '../src/csv/parse';
import type { Db } from '../src/db';
import type { UploadStatus } from '../src/events';
import type { UploadService } from '../src/uploads/service';

const status: UploadStatus = {
  uploadId: 1,
  filename: 'data.csv',
  status: 'processing',
  totalRows: 3,
  validRows: 2,
  processed: 0,
  inserted: 0,
  unchanged: 0,
  conflicts: 0,
  invalid: 1,
  errors: [{ line: 3, field: 'email', message: 'email is not a valid email address' }],
  createdAt: '2026-11-30T00:00:00.000Z',
};

function setup(service: Partial<UploadService> = {}, maxUploadBytes?: number) {
  const uploads: UploadService = {
    accept: vi.fn(async () => ({ upload: status, done: Promise.resolve() })),
    get: vi.fn(async () => status),
    ...service,
  };
  const db = { query: async () => ({ rows: [] }) } as unknown as Db;
  const records = { list: vi.fn() };
  const conflicts = { list: vi.fn(), resolve: vi.fn() };
  return { app: createApp({ db, uploads, records, conflicts, maxUploadBytes }), uploads };
}

const csv = Buffer.from('postId,id,name,email,body\n1,1,n,a@b.com,x');

describe('POST /api/uploads', () => {
  it('accepts a CSV and returns 202 with the upload status', async () => {
    const { app, uploads } = setup();
    const res = await request(app).post('/api/uploads').attach('file', csv, 'data.csv');
    expect(res.status).toBe(202);
    expect(res.body).toEqual(status);
    expect(uploads.accept).toHaveBeenCalledWith('data.csv', csv);
  });

  it('accepts an upper-case .CSV extension', async () => {
    const { app } = setup();
    const res = await request(app).post('/api/uploads').attach('file', csv, 'DATA.CSV');
    expect(res.status).toBe(202);
  });

  it('returns 400 when no file is sent', async () => {
    const { app, uploads } = setup();
    const res = await request(app).post('/api/uploads');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/No file received/);
    expect(uploads.accept).not.toHaveBeenCalled();
  });

  it('returns 400 when the file is in the wrong form field', async () => {
    const { app } = setup();
    const res = await request(app).post('/api/uploads').attach('document', csv, 'data.csv');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/"file" field/);
  });

  it('returns 400 when more than one file is sent', async () => {
    const { app } = setup();
    const res = await request(app)
      .post('/api/uploads')
      .attach('file', csv, 'a.csv')
      .attach('file', csv, 'b.csv');
    expect(res.status).toBe(400);
  });

  it('returns 415 for a file that is not .csv', async () => {
    const { app, uploads } = setup();
    const res = await request(app).post('/api/uploads').attach('file', csv, 'data.xlsx');
    expect(res.status).toBe(415);
    expect(uploads.accept).not.toHaveBeenCalled();
  });

  it('returns 413 when the file is over the size limit', async () => {
    const { app, uploads } = setup({}, 10);
    const res = await request(app).post('/api/uploads').attach('file', csv, 'data.csv');
    expect(res.status).toBe(413);
    expect(res.body.error).toMatch(/too large/);
    expect(uploads.accept).not.toHaveBeenCalled();
  });

  it('returns 400 with the reason when the file content is not usable', async () => {
    const { app } = setup({
      accept: async () => {
        throw new CsvFileError('The file is empty.');
      },
    });
    const res = await request(app).post('/api/uploads').attach('file', csv, 'data.csv');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'The file is empty.' });
  });

  it('returns 500 without leaking details when something unexpected fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { app } = setup({
      accept: async () => {
        throw new Error('connection refused at 10.0.0.5');
      },
    });
    const res = await request(app).post('/api/uploads').attach('file', csv, 'data.csv');
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/10\.0\.0\.5/);
  });
});

describe('GET /api/uploads/:id', () => {
  it('returns the upload status', async () => {
    const { app, uploads } = setup();
    const res = await request(app).get('/api/uploads/1');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(status);
    expect(uploads.get).toHaveBeenCalledWith(1);
  });

  it.each(['abc', '0', '-1', '1.5'])('returns 400 for invalid id %s', async (id) => {
    const { app } = setup();
    const res = await request(app).get(`/api/uploads/${id}`);
    expect(res.status).toBe(400);
  });

  it('returns 404 for an unknown upload', async () => {
    const { app } = setup({ get: async () => null });
    const res = await request(app).get('/api/uploads/999');
    expect(res.status).toBe(404);
  });
});
