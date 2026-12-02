export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;
/** Stops absurd offsets like ?page=999999999 from making the database scan everything. */
export const MAX_PAGE = 100_000;
export const MAX_SEARCH_LENGTH = 200;

export interface ListParams {
  page: number;
  pageSize: number;
  /** Search text, trimmed. Empty string means "no search". */
  q: string;
}

export type ParseResult = { ok: true; params: ListParams } | { ok: false; error: string };

/**
 * Reads ?page=&pageSize=&q= from the URL. Missing values get defaults; anything
 * invalid is rejected with a clear message instead of being silently "fixed",
 * so bugs in the client show up immediately.
 */
export function parseListQuery(query: Record<string, unknown>): ParseResult {
  const page = positiveInt(query.page, 'page', 1, MAX_PAGE);
  if (typeof page === 'string') return { ok: false, error: page };

  const pageSize = positiveInt(query.pageSize, 'pageSize', DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE);
  if (typeof pageSize === 'string') return { ok: false, error: pageSize };

  const rawQ = query.q;
  if (rawQ !== undefined && typeof rawQ !== 'string') return { ok: false, error: 'q must be given once.' };
  const q = (rawQ ?? '').trim();
  if (q.length > MAX_SEARCH_LENGTH) {
    return { ok: false, error: `q must be at most ${MAX_SEARCH_LENGTH} characters.` };
  }

  return { ok: true, params: { page, pageSize, q } };
}

/** Returns the number, or an error message string. */
function positiveInt(value: unknown, name: string, fallback: number, max: number): number | string {
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string') return `${name} must be given once.`;
  if (!/^\d+$/.test(value)) return `${name} must be a positive whole number.`;
  const n = Number(value);
  if (n < 1 || n > max) return `${name} must be between 1 and ${max}.`;
  return n;
}
