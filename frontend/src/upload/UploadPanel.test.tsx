import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getUpload, uploadCsv } from '../api';
import { socket } from '../socket';
import type { UploadStatus } from '../types';
import { UploadPanel } from './UploadPanel';

vi.mock('../api', () => ({ uploadCsv: vi.fn(), getUpload: vi.fn() }));

// A fake socket that lets tests deliver server events.
vi.mock('../socket', () => {
  const handlers = new Map<string, Set<(payload: unknown) => void>>();
  return {
    socket: {
      on: (event: string, handler: (payload: unknown) => void) => {
        if (!handlers.has(event)) handlers.set(event, new Set());
        handlers.get(event)!.add(handler);
      },
      off: (event: string, handler: (payload: unknown) => void) => handlers.get(event)?.delete(handler),
      serverSends: (event: string, payload: unknown) => handlers.get(event)?.forEach((h) => h(payload)),
    },
  };
});

const serverSends = (event: string, payload: unknown) =>
  act(() => (socket as unknown as { serverSends: (e: string, p: unknown) => void }).serverSends(event, payload));

const status = (overrides: Partial<UploadStatus> = {}): UploadStatus => ({
  uploadId: 7,
  filename: 'data.csv',
  status: 'processing',
  totalRows: 500,
  validRows: 498,
  processed: 0,
  inserted: 0,
  unchanged: 0,
  conflicts: 0,
  invalid: 2,
  errors: [
    { line: 10, field: 'email', message: 'email is not a valid email address' },
    { line: 42, field: 'id', message: 'duplicate id 3 (already used on line 4)' },
  ],
  createdAt: '2026-11-30T00:00:00.000Z',
  ...overrides,
});

function chooseFile(name = 'data.csv', content = 'postId,id,name,email,body\n1,1,n,a@b.com,x') {
  const input = screen.getByLabelText('CSV file');
  fireEvent.change(input, { target: { files: [new File([content], name, { type: 'text/csv' })] } });
}

const clickUpload = () => fireEvent.click(screen.getByRole('button', { name: 'Upload' }));

beforeEach(() => {
  vi.mocked(uploadCsv).mockReset();
  vi.mocked(getUpload).mockReset();
  vi.mocked(getUpload).mockResolvedValue(status());
});

describe('UploadPanel', () => {
  it('disables Upload until a file is chosen', () => {
    render(<UploadPanel />);
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
    chooseFile();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeEnabled();
  });

  it('rejects a non-CSV file without contacting the server', () => {
    render(<UploadPanel />);
    chooseFile('photo.png');
    clickUpload();
    expect(screen.getByRole('alert')).toHaveTextContent('"photo.png" is not a .csv file.');
    expect(uploadCsv).not.toHaveBeenCalled();
  });

  it('shows upload percentage, then saving progress, then the summary', async () => {
    let reportProgress!: (fraction: number) => void;
    let accept!: (s: UploadStatus) => void;
    vi.mocked(uploadCsv).mockImplementation((_file, onProgress) => {
      reportProgress = onProgress;
      return new Promise((resolve) => (accept = resolve));
    });

    render(<UploadPanel />);
    chooseFile();
    clickUpload();

    act(() => reportProgress(0.42));
    expect(screen.getByText('Uploading file… 42%')).toBeInTheDocument();

    await act(async () => accept(status()));
    expect(screen.getByText(/Saving rows… 0 \/ 498/)).toBeInTheDocument();
    expect(screen.getByText(/2 invalid rows skipped/)).toBeInTheDocument();

    serverSends('upload:progress', { uploadId: 7, processed: 300, total: 498 });
    expect(screen.getByText(/Saving rows… 300 \/ 498/)).toBeInTheDocument();

    serverSends('upload:finished', status({ status: 'completed', processed: 498, inserted: 490, unchanged: 5, conflicts: 3 }));
    expect(screen.getByText('Finished "data.csv".')).toBeInTheDocument();
    expect(screen.getByText('Added').nextSibling).toHaveTextContent('490');
    expect(screen.getByText('Conflicts to review').nextSibling).toHaveTextContent('3');
    expect(screen.getByText('email is not a valid email address')).toBeInTheDocument();
    expect(screen.getByText('duplicate id 3 (already used on line 4)')).toBeInTheDocument();
  });

  it("ignores progress events from other tabs' uploads", async () => {
    vi.mocked(uploadCsv).mockResolvedValue(status());
    render(<UploadPanel />);
    chooseFile();
    await act(async () => clickUpload());

    serverSends('upload:progress', { uploadId: 999, processed: 400, total: 498 });
    serverSends('upload:finished', status({ uploadId: 999, status: 'completed' }));
    expect(screen.getByText(/Saving rows… 0 \/ 498/)).toBeInTheDocument();
  });

  it('shows the summary even if processing finished before the response arrived', async () => {
    vi.mocked(uploadCsv).mockResolvedValue(status());
    vi.mocked(getUpload).mockResolvedValue(status({ status: 'completed', inserted: 498 }));
    render(<UploadPanel />);
    chooseFile();
    await act(async () => clickUpload());

    expect(screen.getByText('Finished "data.csv".')).toBeInTheDocument();
    expect(getUpload).toHaveBeenCalledWith(7);
  });

  it("shows the server's error message when the upload is rejected", async () => {
    vi.mocked(uploadCsv).mockRejectedValue(new Error('The header row must contain exactly these columns'));
    render(<UploadPanel />);
    chooseFile();
    await act(async () => clickUpload());
    expect(screen.getByRole('alert')).toHaveTextContent('The header row must contain exactly these columns');
  });

  it('explains when saving stopped partway', async () => {
    vi.mocked(uploadCsv).mockResolvedValue(status());
    render(<UploadPanel />);
    chooseFile();
    await act(async () => clickUpload());
    serverSends('upload:finished', status({ status: 'failed', processed: 200 }));
    expect(screen.getByText(/stopped partway through\. 200 of 498 rows were processed/)).toBeInTheDocument();
  });

  it('Clear resets the panel', async () => {
    vi.mocked(uploadCsv).mockRejectedValue(new Error('boom'));
    render(<UploadPanel />);
    chooseFile();
    await act(async () => clickUpload());
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload' })).toBeDisabled();
  });
});
