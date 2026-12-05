import type { RowError } from './csv/validate';

export type UploadState = 'processing' | 'completed' | 'failed';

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
  errors: RowError[];
  createdAt: string;
}

export interface UploadProgress {
  uploadId: number;
  processed: number;
  total: number;
}

export interface ServerToClientEvents {
  'clients:count': (count: number) => void;
  'upload:progress': (progress: UploadProgress) => void;
  'upload:finished': (upload: UploadStatus) => void;
  'records:changed': (payload: { uploadId?: number }) => void;
  'conflicts:changed': (payload: { uploadId?: number }) => void;
  'conflict:resolved': (payload: { conflictId: number; recordId: number; status: 'kept_existing' | 'kept_incoming' }) => void;
}

export type Emit = <E extends keyof ServerToClientEvents>(
  event: E,
  ...args: Parameters<ServerToClientEvents[E]>
) => void;
