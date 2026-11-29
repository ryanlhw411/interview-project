import type { Server as HttpServer } from 'http';
import { Server } from 'socket.io';
import type { Emit, ServerToClientEvents } from './events';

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

/** Broadcasts to every connected browser. */
export function broadcaster(io: IO): Emit {
  return (event, ...args) => {
    io.emit(event, ...args);
  };
}
