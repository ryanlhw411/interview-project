import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('./socket', () => import('./test/fakeSocket'));
// The panels have their own tests; here we only check the status bar.
vi.mock('./upload/UploadPanel', () => ({ UploadPanel: () => null }));
vi.mock('./records/RecordsTable', () => ({ RecordsTable: () => null }));
vi.mock('./conflicts/ConflictPanel', () => ({ ConflictPanel: () => null }));

afterEach(() => vi.unstubAllGlobals());

describe('App', () => {
  it('shows backend status from /api/health', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ status: 'ok', db: 'up' }) }),
    );
    render(<App />);
    expect(await screen.findByText('ok')).toBeInTheDocument();
    expect(screen.getByText('up')).toBeInTheDocument();
  });

  it('shows unreachable when the backend is down', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network')));
    render(<App />);
    expect(await screen.findByText('unreachable')).toBeInTheDocument();
  });
});
