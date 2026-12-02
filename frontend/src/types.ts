// Mirrors backend/src/events.ts and backend/src/csv/validate.ts. Keep them in sync.

export interface RowError {
  line: number;
  field?: string;
  message: string;
}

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

export interface RecordRow {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
  version: number;
  updatedAt: string;
  pendingConflicts: number;
}

export interface RecordPage {
  items: RecordRow[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  q: string;
}

export interface ListParams {
  page: number;
  pageSize: number;
  q: string;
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
  'records:changed': (payload: { uploadId: number }) => void;
  'conflicts:changed': (payload: { uploadId: number }) => void;
}
