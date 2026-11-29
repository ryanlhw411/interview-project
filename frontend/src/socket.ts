import { io, type Socket } from 'socket.io-client';

/** Must match ServerToClientEvents in backend/src/socket.ts. */
export interface ServerToClientEvents {
  'clients:count': (count: number) => void;
}

// Connects to the same origin; Vite (dev) or nginx (Docker) proxies /socket.io to the backend.
export const socket: Socket<ServerToClientEvents> = io({ autoConnect: false });
