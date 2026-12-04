import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import type { ConflictList } from './conflicts/list';
import type { Keep, ResolveResult } from './conflicts/resolve';
import { CsvFileError } from './csv/parse';
import { MAX_INT } from './csv/validate';
import type { Db } from './db';
import type { RecordPage } from './records/list';
import { parseListQuery, type ListParams } from './records/listQuery';
import type { UploadService } from './uploads/service';

/** Largest CSV accepted. Keep in sync with MAX_UPLOAD_BYTES in the frontend and nginx.conf. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface RecordsService {
  list(params: ListParams): Promise<RecordPage>;
}

export interface ConflictsService {
  list(): Promise<ConflictList>;
  resolve(conflictId: number, keep: Keep): Promise<ResolveResult>;
}

export interface AppDeps {
  db: Db;
  uploads: UploadService;
  records: RecordsService;
  conflicts: ConflictsService;
  maxUploadBytes?: number;
}

/**
 * Builds the Express app. Dependencies are passed in (instead of imported)
 * so tests can supply fakes.
 */
export function createApp({ db, uploads, records, conflicts, maxUploadBytes = MAX_UPLOAD_BYTES }: AppDeps) {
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

  // Files are held in memory: the size limit keeps that safe, and having the whole
  // file lets us validate it completely before writing anything.
  const receiveFile = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxUploadBytes, files: 1 },
  }).single('file');

  app.post('/api/uploads', (req, res, next) => {
    receiveFile(req, res, async (err: unknown) => {
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: `The file is too large. The limit is ${formatMb(maxUploadBytes)}.` });
        }
        return res.status(400).json({ error: `Upload rejected: ${err.message}. Send one file in the "file" field.` });
      }
      if (err) return next(err);

      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No file received. Send the CSV in a form field named "file".' });
      }
      if (!file.originalname.toLowerCase().endsWith('.csv')) {
        return res.status(415).json({ error: 'Only .csv files can be uploaded.' });
      }

      try {
        const { upload } = await uploads.accept(file.originalname, file.buffer);
        // 202 Accepted: the file is valid and saving has started; progress comes over Socket.IO.
        res.status(202).json(upload);
      } catch (e) {
        if (e instanceof CsvFileError) return res.status(400).json({ error: e.message });
        next(e);
      }
    });
  });

  app.get('/api/uploads/:id', async (req, res, next) => {
    const id = Number(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ error: 'Upload id must be a positive integer.' });
    try {
      const upload = await uploads.get(id);
      if (!upload) return res.status(404).json({ error: `Upload ${id} not found.` });
      res.json(upload);
    } catch (e) {
      next(e);
    }
  });

  // GET /api/records?page=1&pageSize=20&q=search
  app.get('/api/records', async (req, res, next) => {
    const parsed = parseListQuery(req.query as Record<string, unknown>);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    try {
      res.json(await records.list(parsed.params));
    } catch (e) {
      next(e);
    }
  });

  // GET /api/conflicts: every conflict waiting for review, oldest first.
  app.get('/api/conflicts', async (_req, res, next) => {
    try {
      res.json(await conflicts.list());
    } catch (e) {
      next(e);
    }
  });

  // POST /api/conflicts/:id/resolve with body { "keep": "existing" | "incoming" }
  app.post('/api/conflicts/:id/resolve', async (req, res, next) => {
    const id = Number(req.params.id);
    if (!isValidId(id)) {
      return res.status(400).json({ error: 'Conflict id must be a positive integer.' });
    }
    const keep = req.body?.keep;
    if (keep !== 'existing' && keep !== 'incoming') {
      return res.status(400).json({ error: 'keep must be "existing" or "incoming".' });
    }

    try {
      const result = await conflicts.resolve(id, keep);
      switch (result.kind) {
        case 'resolved':
          return res.json(result);
        case 'not_found':
          return res.status(404).json({ error: `Conflict ${id} not found.` });
        case 'already_resolved':
          return res.status(409).json({
            code: 'already_resolved',
            error: 'Someone else already resolved this conflict.',
            status: result.status,
          });
        case 'stale':
          return res.status(409).json({
            code: 'stale',
            error: 'This record changed since the conflict was found. Review the updated comparison and choose again.',
            conflict: result.conflict,
          });
      }
    } catch (e) {
      next(e);
    }
  });

  // Anything unexpected: log it, and don't leak internals to the client.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error(err);
    res.status(500).json({ error: 'Something went wrong on the server.' });
  });

  return app;
}

function formatMb(bytes: number) {
  return `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;
}

/** Ids are Postgres integers: whole numbers from 1 up to MAX_INT. Bigger numbers would make the query fail. */
function isValidId(id: number) {
  return Number.isInteger(id) && id >= 1 && id <= MAX_INT;
}
