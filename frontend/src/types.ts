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

/** One record as stored in the database or as it arrived in a CSV. */
export interface RecordData {
  id: number;
  postId: number;
  name: string;
  email: string;
  body: string;
}

/** The fields compared between the two versions (id is the same on both sides). */
export const COMPARED_FIELDS = ['postId', 'name', 'email', 'body'] as const;
export type ComparedField = (typeof COMPARED_FIELDS)[number];

export type ResolvedStatus = 'kept_existing' | 'kept_incoming';
export type Keep = 'existing' | 'incoming';

/** A pending conflict: the record as it is now vs. what an upload wanted to write. */
export interface ConflictView {
  conflictId: number;
  recordId: number;
  uploadId: number;
  filename: string;
  existing: RecordData;
  incoming: RecordData;
  changedFields: ComparedField[];
  existingVersion: number;
  currentVersion: number;
  createdAt: string;
}

export interface ConflictList {
  items: ConflictView[];
  total: number;
}

export interface ConflictResolvedEvent {
  conflictId: number;
  recordId: number;
  status: ResolvedStatus;
}

export interface ServerToClientEvents {
  'clients:count': (count: number) => void;
  'upload:progress': (progress: UploadProgress) => void;
  'upload:finished': (upload: UploadStatus) => void;
  'records:changed': (payload: { uploadId?: number }) => void;
  'conflicts:changed': (payload: { uploadId?: number }) => void;
  'conflict:resolved': (payload: ConflictResolvedEvent) => void;
}
