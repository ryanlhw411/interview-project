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
  /** Records were added; lists should refresh. */
  'records:changed': (payload: { uploadId: number }) => void;
  /** New conflicts need review. */
  'conflicts:changed': (payload: { uploadId: number }) => void;
}

/** A function that broadcasts one event. The real one wraps io.emit; tests pass a recorder. */
export type Emit = <E extends keyof ServerToClientEvents>(
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => void;
