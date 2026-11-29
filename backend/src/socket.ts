import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';

/**
 * Events the server pushes to every connected browser.
 * Filled in as features are added (upload progress, conflicts, record updates).
 */
export interface ServerToClientEvents {
  'clients:count': (count: number) => void;
}

export type IO = Server<Record<string, never>, ServerToClientEvents>;

export function createSocketServer(httpServer: HttpServer): IO {
  const io: IO = new Server(httpServer, { cors: { origin: '*' } });

  io.on('connection', (socket) => {
    io.emit('clients:count', io.engine.clientsCount);
    socket.on('disconnect', () => {
      io.emit('clients:count', io.engine.clientsCount);
    });
  });

  return io;
}
