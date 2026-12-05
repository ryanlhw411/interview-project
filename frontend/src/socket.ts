import { io, type Socket } from 'socket.io-client';
import type { ServerToClientEvents } from './types';

export const socket: Socket<ServerToClientEvents> = io({ autoConnect: false });
