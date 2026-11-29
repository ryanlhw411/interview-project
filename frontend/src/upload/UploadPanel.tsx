import { useEffect, useRef, useState, type FormEvent } from 'react';
import { getUpload, uploadCsv } from '../api';
import { socket } from '../socket';
import type { UploadProgress, UploadStatus } from '../types';
import { checkFile } from './checkFile';

/** What the panel is showing. Each phase has exactly the data it needs. */
type Phase =
  | { kind: 'idle' }
  | { kind: 'uploading'; percent: number }
  | { kind: 'processing'; upload: UploadStatus; processed: number }
  | { kind: 'finished'; upload: UploadStatus }
  | { kind: 'error'; message: string };

export function UploadPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const inputRef = useRef<HTMLInputElement>(null);
  // The upload this tab started. Socket events are broadcast to every tab,
  // so we ignore events about other tabs' uploads.
  const activeId = useRef<number | null>(null);

  useEffect(() => {
    const onProgress = (p: UploadProgress) => {
      if (p.uploadId !== activeId.current) return;
      setPhase((prev) =>
        prev.kind === 'processing' && p.processed > prev.processed ? { ...prev, processed: p.processed } : prev,
      );
    };
    const onFinished = (upload: UploadStatus) => {
      if (upload.uploadId !== activeId.current) return;
      setPhase({ kind: 'finished', upload });
    };
    socket.on('upload:progress', onProgress);
    socket.on('upload:finished', onFinished);
    return () => {
      socket.off('upload:progress', onProgress);
      socket.off('upload:finished', onFinished);
    };
  }, []);

  const busy = phase.kind === 'uploading' || phase.kind === 'processing';

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const problem = checkFile(file);
    if (problem) {
      setPhase({ kind: 'error', message: problem });
      return;
    }

    setPhase({ kind: 'uploading', percent: 0 });
    let accepted: UploadStatus;
    try {
      accepted = await uploadCsv(file!, (fraction) =>
        setPhase({ kind: 'uploading', percent: Math.round(fraction * 100) }),
      );
    } catch (err) {
      setPhase({ kind: 'error', message: (err as Error).message });
      return;
    }

    activeId.current = accepted.uploadId;
    setPhase({ kind: 'processing', upload: accepted, processed: accepted.processed });

    // Small files can finish before this tab even receives the HTTP response,
    // so the "finished" event may already have been missed. Ask once to catch up.
    try {
      const latest = await getUpload(accepted.uploadId);
      if (latest.status !== 'processing') {
        setPhase((prev) => (prev.kind === 'finished' ? prev : { kind: 'finished', upload: latest }));
      }
    } catch {
      // Not fatal: the socket event will still arrive.
    }
  }

  function reset() {
    activeId.current = null;
    setFile(null);
    setPhase({ kind: 'idle' });
    if (inputRef.current) inputRef.current.value = '';
  }

  return (
    <section className="card" aria-labelledby="upload-heading">
      <h2 id="upload-heading">Upload CSV</h2>
      <form onSubmit={handleSubmit} className="upload-form">
        <input
          ref={inputRef}
          type="file"
          accept=".csv,text/csv"
          aria-label="CSV file"
          disabled={busy}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            if (!busy) setPhase({ kind: 'idle' });
          }}
        />
        <button type="submit" disabled={busy || !file}>
          Upload
        </button>
        {(phase.kind === 'finished' || phase.kind === 'error') && (
          <button type="button" className="secondary" onClick={reset}>
            Clear
          </button>
        )}
      </form>

      {phase.kind === 'uploading' && (
        <div className="progress" role="status">
          <progress value={phase.percent} max={100} aria-label="Upload progress" />
          <span>Uploading file… {phase.percent}%</span>
        </div>
      )}

      {phase.kind === 'processing' && (
        <div className="progress" role="status">
          <progress value={phase.processed} max={Math.max(phase.upload.validRows, 1)} aria-label="Saving progress" />
          <span>
            Saving rows… {phase.processed} / {phase.upload.validRows}
            {phase.upload.invalid > 0 && ` (${phase.upload.invalid} invalid rows skipped)`}
          </span>
        </div>
      )}

      {phase.kind === 'error' && (
        <p className="message error" role="alert">
          {phase.message}
        </p>
      )}

      {phase.kind === 'finished' && <UploadSummary upload={phase.upload} />}
    </section>
  );
}

function UploadSummary({ upload }: { upload: UploadStatus }) {
  const failed = upload.status === 'failed';
  return (
    <div className="summary" role="status">
      <p className={`message ${failed ? 'error' : 'success'}`}>
        {failed
          ? `Saving "${upload.filename}" stopped partway through. ${upload.processed} of ${upload.validRows} rows were processed; try uploading again.`
          : `Finished "${upload.filename}".`}
      </p>
      <dl className="stats">
        <Stat label="Rows in file" value={upload.totalRows} />
        <Stat label="Added" value={upload.inserted} />
        <Stat label="Unchanged" value={upload.unchanged} />
        <Stat label="Conflicts to review" value={upload.conflicts} highlight={upload.conflicts > 0} />
        <Stat label="Invalid (skipped)" value={upload.invalid} highlight={upload.invalid > 0} />
      </dl>
      {upload.errors.length > 0 && (
        <details open={upload.errors.length <= 10}>
          <summary>
            {upload.invalid} invalid {upload.invalid === 1 ? 'row' : 'rows'}
            {upload.errors.length < upload.invalid && ` (showing the first ${upload.errors.length} problems)`}
          </summary>
          <table className="errors">
            <thead>
              <tr>
                <th>Line</th>
                <th>Column</th>
                <th>Problem</th>
              </tr>
            </thead>
            <tbody>
              {upload.errors.map((e, i) => (
                <tr key={i}>
                  <td>{e.line}</td>
                  <td>{e.field ?? '—'}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function Stat({ label, value, highlight = false }: { label: string; value: number; highlight?: boolean }) {
  return (
    <div className={highlight ? 'stat highlight' : 'stat'}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
