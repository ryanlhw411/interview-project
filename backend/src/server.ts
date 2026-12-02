import { createServer } from 'http';
import type { Pool } from 'pg';
import { createApp } from './app';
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
  // The upload service needs `emit`, which needs `io`, which needs the server,
  // so routes call it through this small forwarder that is filled in below.
  let uploads: UploadService | undefined;
  const app = createApp({
    db: pool,
    uploads: {
      accept: (filename, content) => uploads!.accept(filename, content),
      get: (id) => uploads!.get(id),
    },
    records: { list: (params) => listRecords(pool, params) },
  });

  const httpServer = createServer(app);
  const io = createSocketServer(httpServer);
  uploads = createUploadService(pool, broadcaster(io));

  return { httpServer, io };
}
