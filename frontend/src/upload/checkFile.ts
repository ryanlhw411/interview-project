/** Must match MAX_UPLOAD_BYTES in backend/src/app.ts. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

/**
 * Quick checks before uploading, so obvious mistakes are caught instantly
 * without a round trip. The server repeats every check; this is only for speed.
 * Returns an error message, or null if the file looks fine.
 */
export function checkFile(file: File | null): string | null {
  if (!file) return 'Choose a CSV file first.';
  if (!file.name.toLowerCase().endsWith('.csv')) return `"${file.name}" is not a .csv file.`;
  if (file.size === 0) return `"${file.name}" is empty.`;
  if (file.size > MAX_UPLOAD_BYTES) {
    return `"${file.name}" is ${(file.size / 1024 / 1024).toFixed(1)} MB; the limit is ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`;
  }
  return null;
}
