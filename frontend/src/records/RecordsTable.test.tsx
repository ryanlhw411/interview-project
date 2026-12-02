import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listRecords } from '../api';
import { listenerCount, serverSends } from '../test/fakeSocket';
import type { ListParams, RecordPage, RecordRow } from '../types';
import { RecordsTable } from './RecordsTable';

vi.mock('../api', () => ({ listRecords: vi.fn() }));
vi.mock('../socket', () => import('../test/fakeSocket'));

const row = (id: number, overrides: Partial<RecordRow> = {}): RecordRow => ({
  id,
  postId: Math.ceil(id / 5),
  name: `name ${id}`,
  email: `user${id}@example.com`,
  body: `body ${id}`,
  version: 1,
  updatedAt: '2026-12-02T00:00:00.000Z',
  pendingConflicts: 0,
  ...overrides,
});

/** A fake server holding `total` records (ids 1..total) that supports paging and name search. */
function fakeServer(total: number) {
  const all = Array.from({ length: total }, (_, i) => row(i + 1));
  return async ({ page, pageSize, q }: ListParams): Promise<RecordPage> => {
    const matching = q ? all.filter((r) => r.name.includes(q) || String(r.id) === q) : all;
    return {
      items: matching.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: matching.length,
      totalPages: Math.max(1, Math.ceil(matching.length / pageSize)),
      q,
    };
  };
}

const lastCall = () => vi.mocked(listRecords).mock.calls.at(-1)![0];
const shownIds = () =>
  within(screen.getAllByRole('rowgroup')[1])
    .getAllByRole('row')
    .map((tr) => Number(within(tr).getAllByRole('cell')[0].firstChild!.textContent));
const click = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.mocked(listRecords).mockReset();
  vi.mocked(listRecords).mockImplementation(fakeServer(45));
});

describe('RecordsTable', () => {
  it('loads the first page of 20 records', async () => {
    render(<RecordsTable />);
    expect(await screen.findByText('Showing 1–20 of 45 records')).toBeInTheDocument();
    expect(shownIds()).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument();
    expect(listRecords).toHaveBeenCalledWith({ page: 1, pageSize: 20, q: '' }, expect.any(AbortSignal));
  });

  it('moves between pages and disables buttons at the ends', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    expect(screen.getByRole('button', { name: /First/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Prev/ })).toBeDisabled();

    click(/Next/);
    expect(await screen.findByText('Showing 21–40 of 45 records')).toBeInTheDocument();

    click(/Last/);
    expect(await screen.findByText('Showing 41–45 of 45 records')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Next/ })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Last/ })).toBeDisabled();

    click(/Prev/);
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();

    click(/First/);
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument();
  });

  it('changing rows per page goes back to page 1', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    click(/Next/);
    await screen.findByText('Page 2 of 3');

    fireEvent.change(screen.getByLabelText(/Rows per page/), { target: { value: '50' } });
    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument();
    expect(lastCall()).toEqual({ page: 1, pageSize: 50, q: '' });
  });

  it('waits for typing to pause, then searches once from page 1', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    click(/Next/);
    await screen.findByText('Page 2 of 3');
    vi.mocked(listRecords).mockClear();

    const input = screen.getByLabelText('Search records');
    for (const text of ['n', 'na', 'nam', 'name 4']) fireEvent.change(input, { target: { value: text } });

    expect(await screen.findByText(/matching “name 4”/)).toBeInTheDocument();
    // One request for the final text, not one per keystroke.
    expect(vi.mocked(listRecords).mock.calls.map((c) => c[0])).toEqual([{ page: 1, pageSize: 20, q: 'name 4' }]);
    expect(shownIds()).toEqual([4, 40, 41, 42, 43, 44, 45]);
  });

  it('highlights the search term in results', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'name 12' } });
    await screen.findByText(/matching “name 12”/);
    expect(document.querySelector('mark')?.textContent).toBe('name 12');
  });

  it('trims spaces from the search and ignores a search of only spaces', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    vi.mocked(listRecords).mockClear();
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: '   ' } });
    await act(() => new Promise((r) => setTimeout(r, 400))); // longer than the search delay
    expect(listRecords).not.toHaveBeenCalled();
  });

  it('says when no records match the search', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'nothing like this' } });
    expect(await screen.findByText('No records match “nothing like this”.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('says when there are no records at all', async () => {
    vi.mocked(listRecords).mockImplementation(fakeServer(0));
    render(<RecordsTable />);
    expect(await screen.findByText('No records yet. Upload a CSV to get started.')).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument();
  });

  it('shows an error message when loading fails', async () => {
    vi.mocked(listRecords).mockRejectedValue(new Error('Could not load records (HTTP 500).'));
    render(<RecordsTable />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load records (HTTP 500).');
  });

  it('never lets a slow old response replace a newer one', async () => {
    let finishSlow!: (page: RecordPage) => void;
    const server = fakeServer(45);
    vi.mocked(listRecords)
      .mockImplementationOnce(() => new Promise((resolve) => (finishSlow = resolve))) // first load: slow
      .mockImplementation(server);

    render(<RecordsTable />);
    fireEvent.change(screen.getByLabelText('Search records'), { target: { value: 'name 7' } });
    expect(await screen.findByText(/matching “name 7”/)).toBeInTheDocument();

    // The first (unfiltered) request finally finishes; it must be ignored.
    const stale = await server({ page: 1, pageSize: 20, q: '' });
    await act(async () => {
      finishSlow(stale);
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(screen.getByText(/matching “name 7”/)).toBeInTheDocument();
    expect(shownIds()).toEqual([7]);
  });

  it('reloads the current page and search when another tab changes the data', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    click(/Next/);
    await screen.findByText('Page 2 of 3');

    // Another tab uploaded 10 more records.
    vi.mocked(listRecords).mockImplementation(fakeServer(55));
    serverSends('records:changed', { uploadId: 9 });
    expect(await screen.findByText('Showing 21–40 of 55 records')).toBeInTheDocument();
    expect(lastCall()).toEqual({ page: 2, pageSize: 20, q: '' });
  });

  it('reloads when new conflicts appear, and shows a badge on affected records', async () => {
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');

    const server = fakeServer(45);
    vi.mocked(listRecords).mockImplementation(async (p) => {
      const page = await server(p);
      return { ...page, items: page.items.map((r) => (r.id === 3 ? { ...r, pendingConflicts: 1 } : r)) };
    });
    serverSends('conflicts:changed', { uploadId: 9 });
    expect(await screen.findByText('conflict')).toBeInTheDocument();
  });

  it('jumps to the last page if the current page no longer exists', async () => {
    vi.mocked(listRecords).mockImplementation(fakeServer(45));
    render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    click(/Last/);
    await screen.findByText('Page 3 of 3');

    vi.mocked(listRecords).mockImplementation(fakeServer(15));
    serverSends('records:changed', { uploadId: 9 });
    expect(await screen.findByText('Showing 1–15 of 15 records')).toBeInTheDocument();
    expect(lastCall()).toEqual({ page: 1, pageSize: 20, q: '' });
  });

  it('stops listening for live updates when removed', async () => {
    const { unmount } = render(<RecordsTable />);
    await screen.findByText('Page 1 of 3');
    expect(listenerCount('records:changed')).toBe(1);
    unmount();
    expect(listenerCount('records:changed')).toBe(0);
  });

  it('shows line breaks from the stored literal \\n in the body', async () => {
    vi.mocked(listRecords).mockResolvedValue({
      items: [row(1, { body: 'line one\\nline two' })],
      page: 1,
      pageSize: 20,
      total: 1,
      totalPages: 1,
      q: '',
    });
    render(<RecordsTable />);
    await screen.findByText('Showing 1–1 of 1 records');
    await waitFor(() => expect(document.querySelector('.body-cell')!.textContent).toBe('line one\nline two'));
  });
});
