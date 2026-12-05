import { createServer } from 'http';
import type { Pool } from 'pg';
import { createApp } from './app';
import { listPendingConflicts } from './conflicts/list';
import { resolveConflict } from './conflicts/resolve';
import type { Emit } from './events';
import { listRecords } from './records/list';
import { broadcaster, createSocketServer } from './socket';
import { createUploadService, type UploadService } from './uploads/service';

export function createAppServer(pool: Pool) {
  let uploads: UploadService | undefined;
  let emit: Emit = () => {};

  const app = createApp({
    db: pool,
    uploads: {
      accept: (filename, content) => uploads!.accept(filename, content),
      get: (id) => uploads!.get(id),
    },
    records: { list: (params) => listRecords(pool, params) },
    conflicts: {
      list: () => listPendingConflicts(pool),
      resolve: (conflictId, keep) => resolveConflict(pool, emit, conflictId, keep),
    },
  });

  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);
  emit = broadcaster(io);
  uploads = createUploadService(pool, emit);

  return { httpServer, io };
}
