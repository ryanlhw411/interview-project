import { io, type Socket } from 'socket.io-client';
import type { ServerToClientEvents } from './types';

// Connects to the same origin; Vite (dev) or nginx (Docker) proxies /socket.io to the backend.
export const socket: Socket<ServerToClientEvents> = io({ autoConnect: false });
