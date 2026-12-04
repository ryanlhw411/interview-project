import { createServer } from 'http';
import type { Pool } from 'pg';
import { createApp } from './app';
import { listPendingConflicts } from './conflicts/list';
import { resolveConflict } from './conflicts/resolve';
import type { Emit } from './events';
import { listRecords } from './records/list';
import { broadcaster, createSocketServer } from './socket';
import { createUploadService, type UploadService } from './uploads/service';

/**
 * Wires Express, Socket.IO and the upload service onto one HTTP server.
 *
 * The Express app must be given to createServer *before* Socket.IO attaches.
 * Socket.IO then routes /socket.io requests to itself and everything else to Express.
 * (Adding Express afterwards makes both answer /socket.io requests and crashes the server.)
 */
export function createAppServer(pool: Pool) {
  // Services that broadcast need `emit`, which needs `io`, which needs the server.
  // So routes call them through these small forwarders, filled in below.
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
