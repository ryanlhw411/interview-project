import type { ListParams, RecordPage, UploadStatus } from './types';

export interface Health {
  status: 'ok' | 'degraded';
  db: 'up' | 'down';
}

export async function getHealth(): Promise<Health> {
  const res = await fetch('/api/health');
  if (!res.ok && res.status !== 503) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/**
 * Uploads a CSV. Uses XMLHttpRequest instead of fetch because fetch can't
 * report upload progress. `onProgress` receives a fraction from 0 to 1.
 * Resolves with the upload status once the server has accepted the file (HTTP 202).
 */
export function uploadCsv(file: File, onProgress: (fraction: number) => void): Promise<UploadStatus> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/uploads');

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };

    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Non-JSON response (e.g. a proxy error page); handled below.
      }
      if (xhr.status === 202) {
        resolve(body as UploadStatus);
      } else {
        const message = (body as { error?: string } | null)?.error;
        reject(new Error(message ?? `Upload failed (HTTP ${xhr.status}).`));
      }
    };

    xhr.onerror = () => reject(new Error('Could not reach the server. Is the backend running?'));

    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}

/**
 * Loads one page of records. `signal` lets the caller cancel the request when
 * the user has already moved on (typed more, changed page).
 */
export async function listRecords(params: ListParams, signal?: AbortSignal): Promise<RecordPage> {
  const query = new URLSearchParams({
    page: String(params.page),
    pageSize: String(params.pageSize),
  });
  if (params.q) query.set('q', params.q);

  const res = await fetch(`/api/records?${query}`, { signal });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? `Could not load records (HTTP ${res.status}).`);
  }
  return res.json();
}

export async function getUpload(uploadId: number): Promise<UploadStatus> {
  const res = await fetch(`/api/uploads/${uploadId}`);
  if (!res.ok) throw new Error(`Could not load upload ${uploadId} (HTTP ${res.status}).`);
  return res.json();
}
