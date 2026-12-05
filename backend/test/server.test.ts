import type { AddressInfo } from 'net';
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAppServer } from '../src/server';

let base: string;
let close: () => Promise<void>;

beforeAll(async () => {
  const fakePool = { query: async () => ({ rows: [] }) } as unknown as Pool;
  const { httpServer, io } = createAppServer(fakePool);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  base = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
  close = () => new Promise((resolve) => io.close(() => resolve()));
});

afterAll(async () => {
  await close();
});

describe('HTTP server wiring', () => {
  it('serves the API through Express', async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok', db: 'up' });
  });

  it('lets Socket.IO handle its own requests without Express interfering', async () => {
    const open = await fetch(`${base}/socket.io/?EIO=4&transport=polling`);
    expect(open.status).toBe(200);
    const sid = JSON.parse((await open.text()).slice(1)).sid as string;

    const join = await fetch(`${base}/socket.io/?EIO=4&transport=polling&sid=${sid}`, { method: 'POST', body: '40' });
    expect(join.status).toBe(200);
    const poll = await fetch(`${base}/socket.io/?EIO=4&transport=polling&sid=${sid}`);
    expect(poll.status).toBe(200);
    expect(await poll.text()).toMatch(/^40/);

    expect((await fetch(`${base}/api/health`)).status).toBe(200);
  });

  it('returns 404 JSON for unknown API routes', async () => {
    const res = await fetch(`${base}/api/nope`);
    expect(res.status).toBe(404);
  });
});
