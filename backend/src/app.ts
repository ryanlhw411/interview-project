import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { CsvFileError } from './csv/parse';
import type { Db } from './db';
import type { RecordPage } from './records/list';
import { parseListQuery, type ListParams } from './records/listQuery';
import type { UploadService } from './uploads/service';

/** Largest CSV accepted. Keep in sync with MAX_UPLOAD_BYTES in the frontend and nginx.conf. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface RecordsService {
  list(params: ListParams): Promise<RecordPage>;
}

export interface AppDeps {
  db: Db;
  uploads: UploadService;
  records: RecordsService;
  maxUploadBytes?: number;
}

/**
 * Builds the Express app. Dependencies are passed in (instead of imported)
 * so tests can supply fakes.
 */
export function createApp({ db, uploads, records, maxUploadBytes = MAX_UPLOAD_BYTES }: AppDeps) {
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
    if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'Upload id must be a positive integer.' });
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
