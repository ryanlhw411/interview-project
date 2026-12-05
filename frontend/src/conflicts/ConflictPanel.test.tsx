import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { listConflicts, resolveConflict, type ResolveOutcome } from '../api';
import { listenerCount, serverSends } from '../test/fakeSocket';
import type { ConflictView } from '../types';
import { ConflictPanel } from './ConflictPanel';

vi.mock('../api', () => ({ listConflicts: vi.fn(), resolveConflict: vi.fn() }));
vi.mock('../socket', () => import('../test/fakeSocket'));

/** A pending conflict on `recordId` where only the name differs (unless overridden). */
function conflict(conflictId: number, recordId: number, overrides: Partial<ConflictView> = {}): ConflictView {
  return {
    conflictId,
    recordId,
    uploadId: 2,
    filename: 'tab-b.csv',
    existing: { id: recordId, postId: 1, name: 'old name', email: 'a@example.com', body: 'same body' },
    incoming: { id: recordId, postId: 1, name: 'new name', email: 'a@example.com', body: 'same body' },
    changedFields: ['name'],
    existingVersion: 1,
    currentVersion: 1,
    createdAt: '2026-12-05T00:00:00.000Z',
    ...overrides,
  };
}

/** Makes the fake server return these conflicts. */
function serverHas(...items: ConflictView[]) {
  vi.mocked(listConflicts).mockResolvedValue({ items, total: items.length });
}

/** Finds a conflict card by its heading, e.g. card(3) for "Record #3". */
const card = (recordId: number) => screen.getByRole('article', { name: `Record #${recordId}` });
const queryCard = (recordId: number) => screen.queryByRole('article', { name: `Record #${recordId}` });
const button = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  vi.mocked(listConflicts).mockReset();
  vi.mocked(resolveConflict).mockReset();
});

describe('ConflictPanel: showing conflicts', () => {
  it('says so when there are no conflicts', async () => {
    serverHas();
    render(<ConflictPanel />);
    expect(await screen.findByText(/No conflicts/)).toBeInTheDocument();
  });

  it('shows both versions side by side and marks the changed fields', async () => {
    serverHas(conflict(7, 3));
    render(<ConflictPanel />);

    const c = await screen.findByRole('article', { name: 'Record #3' });
    expect(screen.getByText('1 waiting for review')).toBeInTheDocument();
    expect(within(c).getByText('tab-b.csv', { selector: 'strong' })).toBeInTheDocument();

    const nameRow = within(c).getByRole('row', { name: /Name/ });
    expect(within(nameRow).getByText('changed')).toBeInTheDocument();
    expect(within(nameRow).getByText('old name')).toHaveClass('old');
    expect(within(nameRow).getByText('new name')).toHaveClass('new');

    // Unchanged fields are shown but not marked.
    const emailRow = within(c).getByRole('row', { name: /Email/ });
    expect(within(emailRow).queryByText('changed')).not.toBeInTheDocument();
  });

  it('shows line breaks in the body instead of the characters \\n', async () => {
    serverHas(conflict(7, 3, { incoming: { ...conflict(7, 3).incoming, body: 'line one\\nline two' }, changedFields: ['name', 'body'] }));
    render(<ConflictPanel />);
    const c = await screen.findByRole('article', { name: 'Record #3' });
    expect(within(c).getByText((_, el) => el?.textContent === 'line one\nline two' && el.tagName === 'TD')).toBeInTheDocument();
  });

  it('warns when the record changed after the conflict was found', async () => {
    serverHas(conflict(7, 3, { existingVersion: 1, currentVersion: 2 }));
    render(<ConflictPanel />);
    expect(await screen.findByText(/has been changed since this upload/)).toBeInTheDocument();
  });

  it('shows 10 conflicts at a time with a "Show more" button', async () => {
    serverHas(...Array.from({ length: 12 }, (_, i) => conflict(i + 1, i + 1)));
    render(<ConflictPanel />);
    await screen.findByText('12 waiting for review');
    expect(screen.getAllByRole('article')).toHaveLength(10);

    fireEvent.click(button(/Show 2 more/));
    expect(screen.getAllByRole('article')).toHaveLength(12);
    expect(screen.queryByRole('button', { name: /Show/ })).not.toBeInTheDocument();
  });

  it('shows an error when the list cannot be loaded', async () => {
    vi.mocked(listConflicts).mockRejectedValue(new Error('Could not load conflicts (HTTP 500).'));
    render(<ConflictPanel />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load conflicts');
  });
});

describe('ConflictPanel: resolving', () => {
  it.each([
    ['Use incoming', 'incoming', 'kept_incoming', 'the incoming version'],
    ['Keep current', 'existing', 'kept_existing', 'the current version'],
  ] as const)('"%s" sends keep=%s and removes the card', async (label, keep, status, text) => {
    serverHas(conflict(7, 3));
    vi.mocked(resolveConflict).mockResolvedValue({
      kind: 'resolved',
      conflictId: 7,
      recordId: 3,
      status,
      record: { ...conflict(7, 3).incoming, version: 2 },
    });
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(new RegExp(`${label} version of record 3`)));

    expect(await screen.findByText(`Record #3: kept ${text}.`)).toBeInTheDocument();
    expect(resolveConflict).toHaveBeenCalledWith(7, keep);
    expect(queryCard(3)).not.toBeInTheDocument();
  });

  it('disables both buttons while saving, so a double click sends one request', async () => {
    serverHas(conflict(7, 3));
    let finish!: (outcome: ResolveOutcome) => void;
    vi.mocked(resolveConflict).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Use incoming/));
    fireEvent.click(button(/Use incoming/));
    fireEvent.click(button(/Keep current/));

    expect(button(/Use incoming/)).toBeDisabled();
    expect(button(/Keep current/)).toBeDisabled();
    expect(screen.getByText('Saving…')).toBeInTheDocument();
    expect(resolveConflict).toHaveBeenCalledTimes(1);

    finish({ kind: 'not_found', message: 'gone' });
    await waitFor(() => expect(queryCard(3)).not.toBeInTheDocument());
  });

  it('tells the user when another session already resolved it', async () => {
    serverHas(conflict(7, 3));
    vi.mocked(resolveConflict).mockResolvedValue({ kind: 'already_resolved', status: 'kept_existing', message: '' });
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Use incoming/));

    expect(
      await screen.findByText(/another session already resolved this and chose the current version. Your choice was not applied/),
    ).toBeInTheDocument();
    expect(queryCard(3)).not.toBeInTheDocument();
  });

  it('when stale, shows the latest saved version and asks again', async () => {
    serverHas(conflict(7, 3));
    const refreshed = conflict(7, 3, {
      existing: { ...conflict(7, 3).existing, name: 'name from tab A' },
      existingVersion: 2,
      currentVersion: 2,
    });
    vi.mocked(resolveConflict).mockResolvedValue({ kind: 'stale', conflict: refreshed, message: '' });
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Use incoming/));

    // The card stays, now comparing against the newest data, and the buttons work again.
    expect(await within(card(3)).findByText(/changed by someone else/)).toBeInTheDocument();
    expect(within(card(3)).getByText('name from tab A')).toBeInTheDocument();
    expect(within(card(3)).queryByText('old name')).not.toBeInTheDocument();
    expect(button(/Use incoming/)).toBeEnabled();
  });

  it('removes the card when the conflict no longer exists', async () => {
    serverHas(conflict(7, 3));
    vi.mocked(resolveConflict).mockResolvedValue({ kind: 'not_found', message: 'Conflict 7 not found.' });
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Keep current/));

    expect(await screen.findByText('Record #3: Conflict 7 not found.')).toBeInTheDocument();
    expect(queryCard(3)).not.toBeInTheDocument();
  });

  it('shows a network error on the card and lets the user try again', async () => {
    serverHas(conflict(7, 3));
    vi.mocked(resolveConflict).mockRejectedValue(new Error('Could not reach the server. Is the backend running?'));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Use incoming/));

    expect(await within(card(3)).findByRole('alert')).toHaveTextContent('Could not reach the server');
    expect(button(/Use incoming/)).toBeEnabled();
  });
});

describe('ConflictPanel: live updates from other tabs', () => {
  it('removes a conflict another tab resolved and says what they chose', async () => {
    serverHas(conflict(7, 3), conflict(8, 4));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    serverSends('conflict:resolved', { conflictId: 7, recordId: 3, status: 'kept_incoming' });

    expect(queryCard(3)).not.toBeInTheDocument();
    expect(card(4)).toBeInTheDocument();
    expect(screen.getByText('Record #3: another session chose the incoming version.')).toBeInTheDocument();
  });

  it('does not say "another session" about its own choice', async () => {
    serverHas(conflict(7, 3));
    vi.mocked(resolveConflict).mockResolvedValue({
      kind: 'resolved',
      conflictId: 7,
      recordId: 3,
      status: 'kept_incoming',
      record: { ...conflict(7, 3).incoming, version: 2 },
    });
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    fireEvent.click(button(/Use incoming/));
    await screen.findByText('Record #3: kept the incoming version.');
    // The server broadcasts to every tab, including this one.
    serverSends('conflict:resolved', { conflictId: 7, recordId: 3, status: 'kept_incoming' });

    expect(screen.queryByText(/another session/)).not.toBeInTheDocument();
  });

  it('reloads when another tab uploads new conflicts', async () => {
    serverHas(conflict(7, 3));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    serverHas(conflict(7, 3), conflict(9, 5, { filename: 'tab-a.csv' }));
    serverSends('conflicts:changed', { uploadId: 3 });

    expect(await screen.findByRole('article', { name: 'Record #5' })).toBeInTheDocument();
    expect(screen.getByText('2 waiting for review')).toBeInTheDocument();
  });

  it('reloads after reconnecting, in case events were missed', async () => {
    serverHas(conflict(7, 3));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    serverHas();
    serverSends('connect');

    await waitFor(() => expect(queryCard(3)).not.toBeInTheDocument());
    expect(listConflicts).toHaveBeenCalledTimes(2);
  });

  it('a slow old reload never overwrites a newer one', async () => {
    serverHas(conflict(7, 3));
    render(<ConflictPanel />);
    await screen.findByRole('article', { name: 'Record #3' });

    // First reload is slow and returns old data; second is fast and returns new data.
    let finishSlow!: (list: { items: ConflictView[]; total: number }) => void;
    vi.mocked(listConflicts)
      .mockReturnValueOnce(new Promise((resolve) => (finishSlow = resolve)))
      .mockResolvedValueOnce({ items: [conflict(9, 5)], total: 1 });
    serverSends('conflicts:changed', {});
    serverSends('conflicts:changed', {});
    await screen.findByRole('article', { name: 'Record #5' });

    finishSlow({ items: [conflict(7, 3)], total: 1 });
    await new Promise((r) => setTimeout(r, 0));
    expect(queryCard(3)).not.toBeInTheDocument();
    expect(card(5)).toBeInTheDocument();
  });

  it('stops listening when it is removed from the page', async () => {
    serverHas();
    const { unmount } = render(<ConflictPanel />);
    await screen.findByText(/No conflicts/);
    expect(listenerCount('conflicts:changed')).toBe(1);

    unmount();

    expect(listenerCount('conflicts:changed')).toBe(0);
    expect(listenerCount('conflict:resolved')).toBe(0);
    expect(listenerCount('connect')).toBe(0);
  });
});
