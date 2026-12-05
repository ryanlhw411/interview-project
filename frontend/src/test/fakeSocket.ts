import { act } from '@testing-library/react';

const handlers = new Map<string, Set<(payload: unknown) => void>>();

export const socket = {
  on(event: string, handler: (payload: unknown) => void) {
    if (!handlers.has(event)) handlers.set(event, new Set());
    handlers.get(event)!.add(handler);
  },
  off(event: string, handler: (payload: unknown) => void) {
    handlers.get(event)?.delete(handler);
  },
  connect() {},
  disconnect() {},
};

export function serverSends(event: string, payload?: unknown) {
  act(() => {
    handlers.get(event)?.forEach((handler) => handler(payload));
  });
}

export function listenerCount(event: string) {
  return handlers.get(event)?.size ?? 0;
}
