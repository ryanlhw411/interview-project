import type { RowError } from './csv/validate';

export type UploadState = 'processing' | 'completed' | 'failed';

/** Everything the UI needs to show about an upload. Returned by the API and pushed over Socket.IO. */
export interface UploadStatus {
  uploadId: number;
  filename: string;
  status: UploadState;
  totalRows: number;
  validRows: number;
  processed: number;
  inserted: number;
  unchanged: number;
  conflicts: number;
  invalid: number;
  /** First few validation errors (capped); `invalid` has the full count. */
  errors: RowError[];
  createdAt: string;
}

export interface UploadProgress {
  uploadId: number;
  processed: number;
  total: number;
}

/**
 * Events the server pushes to every connected browser.
 * Keep in sync with frontend/src/types.ts.
 */
export interface ServerToClientEvents {
  'clients:count': (count: number) => void;
  'upload:progress': (progress: UploadProgress) => void;
  'upload:finished': (upload: UploadStatus) => void;
  /** Records were added or changed; lists should refresh. */
  'records:changed': (payload: { uploadId?: number }) => void;
  /** The list of pending conflicts changed (new ones, or one was resolved/refreshed). */
  'conflicts:changed': (payload: { uploadId?: number }) => void;
  /** A conflict was resolved, so other tabs can say "resolved by someone else". */
  'conflict:resolved': (payload: { conflictId: number; recordId: number; status: 'kept_existing' | 'kept_incoming' }) => void;
}

/** A function that broadcasts one event. The real one wraps io.emit; tests pass a recorder. */
export type Emit = <E extends keyof ServerToClientEvents>(
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => void;
