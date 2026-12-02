import { useEffect, useState } from 'react';
import { listRecords } from '../api';
import { socket } from '../socket';
import type { ListParams, RecordPage } from '../types';
import { useDebouncedValue } from '../useDebouncedValue';
import { displayBody, Highlight } from './Highlight';

export const PAGE_SIZES = [10, 20, 50, 100];
export const SEARCH_DELAY_MS = 300;

export function RecordsTable() {
  // What the user is typing (updates on every keystroke)...
  const [search, setSearch] = useState('');
  // ...and what we actually search for (only after typing pauses).
  const debouncedSearch = useDebouncedValue(search.trim(), SEARCH_DELAY_MS);

  const [params, setParams] = useState<ListParams>({ page: 1, pageSize: 20, q: '' });
  const [data, setData] = useState<RecordPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Bumped when another tab changes the data, to reload the current page.
  const [reloadCount, setReloadCount] = useState(0);

  // A new search starts again from page 1.
  useEffect(() => {
    setParams((p) => (p.q === debouncedSearch ? p : { ...p, q: debouncedSearch, page: 1 }));
  }, [debouncedSearch]);

  // Load whenever the page, page size or search changes.
  useEffect(() => {
    // Cancel this request if params change before it finishes, so a slow old
    // response can never overwrite a newer one.
    const controller = new AbortController();
    setLoading(true);

    listRecords(params, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        setError(null);
        // The page we were on no longer exists (e.g. results shrank): go to the last page.
        if (params.page > result.totalPages) {
          setParams((p) => ({ ...p, page: result.totalPages }));
        }
      })
      .catch((err: Error) => {
        if (controller.signal.aborted) return;
        setError(err.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [params, reloadCount]);

  // Live updates: when any tab's upload adds records or creates conflicts,
  // reload the page being viewed (keeping the same page and search).
  useEffect(() => {
    const reload = () => setReloadCount((n) => n + 1);
    socket.on('records:changed', reload);
    socket.on('conflicts:changed', reload);
    return () => {
      socket.off('records:changed', reload);
      socket.off('conflicts:changed', reload);
    };
  }, []);

  const goTo = (page: number) => setParams((p) => ({ ...p, page }));
  const page = data?.page ?? params.page;
  const totalPages = data?.totalPages ?? 1;
  const first = data && data.total > 0 ? (data.page - 1) * data.pageSize + 1 : 0;
  const last = data ? first + data.items.length - (data.items.length ? 1 : 0) : 0;

  return (
    <section className="card" aria-labelledby="records-heading">
      <div className="records-header">
        <h2 id="records-heading">Records</h2>
        <input
          type="search"
          className="search"
          placeholder="Search name, email, body or id…"
          aria-label="Search records"
          value={search}
          maxLength={200}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      <p className="records-meta" aria-live="polite">
        {data && data.total > 0 && (
          <>
            Showing {first}–{last} of {data.total} {data.q ? `matching “${data.q}”` : 'records'}
          </>
        )}
        {loading && <span className="loading"> Loading…</span>}
      </p>

      {error && (
        <p className="message error" role="alert">
          {error}
        </p>
      )}

      {data && data.total === 0 && !loading && (
        <p className="empty">
          {data.q ? `No records match “${data.q}”.` : 'No records yet. Upload a CSV to get started.'}
        </p>
      )}

      {data && data.items.length > 0 && (
        // Keep showing the previous results (dimmed) while the next ones load,
        // so the table doesn't flash empty on every keystroke or page change.
        <div className={loading ? 'table-wrap stale' : 'table-wrap'}>
          <table className="records">
            <thead>
              <tr>
                <th scope="col">ID</th>
                <th scope="col">Post</th>
                <th scope="col">Name</th>
                <th scope="col">Email</th>
                <th scope="col">Body</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td data-label="ID">
                    {r.id}
                    {r.pendingConflicts > 0 && (
                      <span className="badge" title="This record has changes waiting for review">
                        {r.pendingConflicts === 1 ? 'conflict' : `${r.pendingConflicts} conflicts`}
                      </span>
                    )}
                  </td>
                  <td data-label="Post">{r.postId}</td>
                  <td data-label="Name">
                    <Highlight text={r.name} term={data.q} />
                  </td>
                  <td data-label="Email">
                    <Highlight text={r.email} term={data.q} />
                  </td>
                  <td data-label="Body">
                    <div className="body-cell">
                      <Highlight text={displayBody(r.body)} term={data.q} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <nav className="pagination" aria-label="Pagination">
        <button type="button" className="secondary" onClick={() => goTo(1)} disabled={page <= 1}>
          « First
        </button>
        <button type="button" className="secondary" onClick={() => goTo(page - 1)} disabled={page <= 1}>
          ‹ Prev
        </button>
        <span className="page-of">
          Page {page} of {totalPages}
        </span>
        <button type="button" className="secondary" onClick={() => goTo(page + 1)} disabled={page >= totalPages}>
          Next ›
        </button>
        <button
          type="button"
          className="secondary"
          onClick={() => goTo(totalPages)}
          disabled={page >= totalPages}
        >
          Last »
        </button>
        <label className="page-size">
          Rows per page{' '}
          <select
            value={params.pageSize}
            onChange={(e) => setParams((p) => ({ ...p, pageSize: Number(e.target.value), page: 1 }))}
          >
            {PAGE_SIZES.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </nav>
    </section>
  );
}
