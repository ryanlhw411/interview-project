import cors from 'cors';
import express from 'express';
import type { Db } from './db';

export interface AppDeps {
  db: Db;
}

/**
 * Builds the Express app. Dependencies are passed in (instead of imported)
 * so tests can supply a fake database.
 */
export function createApp({ db }: AppDeps) {
  const app = express();
  app.use(cors());
  app.use(express.json());

  app.get('/api/health', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({ status: 'ok', db: 'up' });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'down' });
    }
  });

  // TODO: POST /api/uploads, GET /api/records, GET /api/conflicts, POST /api/conflicts/:id/resolve

  return app;
}
