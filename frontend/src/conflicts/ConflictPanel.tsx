import { useCallback, useEffect, useRef, useState } from 'react';
import { listConflicts, resolveConflict } from '../api';
import { displayBody } from '../records/Highlight';
import { socket } from '../socket';
import {
  COMPARED_FIELDS,
  type ComparedField,
  type ConflictResolvedEvent,
  type ConflictView,
  type Keep,
  type ResolvedStatus,
} from '../types';

/** How many conflicts to show before "Show more". */
export const PAGE = 10;

const FIELD_LABELS: Record<ComparedField, string> = {
  postId: 'Post ID',
  name: 'Name',
  email: 'Email',
  body: 'Body',
};

type Tone = 'success' | 'info' | 'warning' | 'error';
interface Note {
  tone: Tone;
  text: string;
}

const choice = (status: ResolvedStatus) => (status === 'kept_incoming' ? 'the incoming version' : 'the current version');

export function ConflictPanel() {
  const [conflicts, setConflicts] = useState<ConflictView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);
  // Conflicts with a request in flight (their buttons are disabled).
  const [busy, setBusy] = useState<Set<number>>(new Set());
  // A message shown on one conflict card (e.g. "this changed, choose again").
  const [cardNotes, setCardNotes] = useState<Map<number, Note>>(new Map());
  // Recent activity shown at the top of the panel, newest first.
  const [activity, setActivity] = useState<Note[]>([]);

  // Conflicts this tab resolved. The server broadcasts conflict:resolved to every tab
  // (including this one), so this tells "I did it" apart from "another tab did it".
  const resolvedHere = useRef(new Set<number>());
  // Only the newest list request may update the screen.
  const latestLoad = useRef(0);
  const conflictsRef = useRef<ConflictView[] | null>(null);
  conflictsRef.current = conflicts;

  const addActivity = (note: Note) => setActivity((prev) => [note, ...prev].slice(0, 3));
  const setCardNote = (id: number, note: Note | null) =>
    setCardNotes((prev) => {
      const next = new Map(prev);
      if (note) next.set(id, note);
      else next.delete(id);
      return next;
    });
  const removeConflict = (id: number) => setConflicts((prev) => prev?.filter((c) => c.conflictId !== id) ?? prev);

  const load = useCallback(async () => {
    const request = ++latestLoad.current;
    try {
      const list = await listConflicts();
      if (request !== latestLoad.current) return;
      setConflicts(list.items);
      setLoadError(null);
    } catch (err) {
      if (request !== latestLoad.current) return;
      setLoadError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    load();

    // Another tab's upload created conflicts, or a conflict was resolved/refreshed: reload.
    const onChanged = () => load();
    // Show who resolved what straight away, without waiting for the reload.
    const onResolved = (event: ConflictResolvedEvent) => {
      if (resolvedHere.current.has(event.conflictId)) return;
      const wasShown = conflictsRef.current?.some((c) => c.conflictId === event.conflictId);
      removeConflict(event.conflictId);
      if (wasShown) {
        addActivity({
          tone: 'info',
          text: `Record #${event.recordId}: another session chose ${choice(event.status)}.`,
        });
      }
    };
    // After a reconnect we may have missed events, so reload.
    const onConnect = () => load();

    socket.on('conflicts:changed', onChanged);
    socket.on('conflict:resolved', onResolved);
    socket.on('connect', onConnect);
    return () => {
      socket.off('conflicts:changed', onChanged);
      socket.off('conflict:resolved', onResolved);
      socket.off('connect', onConnect);
    };
  }, [load]);

  async function resolve(conflict: ConflictView, keep: Keep) {
    const id = conflict.conflictId;
    setBusy((prev) => new Set(prev).add(id));
    setCardNote(id, null);
    resolvedHere.current.add(id);

    try {
      const outcome = await resolveConflict(id, keep);
      switch (outcome.kind) {
        case 'resolved':
          removeConflict(id);
          addActivity({ tone: 'success', text: `Record #${outcome.recordId}: kept ${choice(outcome.status)}.` });
          break;
        case 'already_resolved':
          // Another tab won the race. Nothing was changed by this click.
          resolvedHere.current.delete(id);
          removeConflict(id);
          addActivity({
            tone: 'warning',
            text: `Record #${conflict.recordId}: another session already resolved this and chose ${choice(outcome.status)}. Your choice was not applied.`,
          });
          break;
        case 'stale':
          // The record changed since this conflict was found. Show the refreshed
          // comparison and let the user decide again with the real current data.
          resolvedHere.current.delete(id);
          setConflicts((prev) => prev?.map((c) => (c.conflictId === id ? outcome.conflict : c)) ?? prev);
          setCardNote(id, {
            tone: 'warning',
            text: 'This record was changed by someone else. The “Current” column now shows the latest saved version. Please choose again.',
          });
          break;
        case 'not_found':
          resolvedHere.current.delete(id);
          removeConflict(id);
          addActivity({ tone: 'info', text: `Record #${conflict.recordId}: ${outcome.message}` });
          break;
      }
    } catch (err) {
      resolvedHere.current.delete(id);
      setCardNote(id, { tone: 'error', text: (err as Error).message });
    } finally {
      setBusy((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  }

  const total = conflicts?.length ?? 0;
  const shown = conflicts?.slice(0, limit) ?? [];

  return (
    <section className="card" aria-labelledby="conflicts-heading">
      <h2 id="conflicts-heading">
        Conflicts
        {total > 0 && <span className="count">{total} waiting for review</span>}
      </h2>

      <div aria-live="polite">
        {activity.map((note, i) => (
          <p key={`${i}-${note.text}`} className={`message ${note.tone}`}>
            {note.text}
          </p>
        ))}
      </div>

      {loadError && (
        <p className="message error" role="alert">
          {loadError}
        </p>
      )}

      {conflicts && total === 0 && (
        <p className="empty">No conflicts. When an upload changes an existing record, it will appear here for review.</p>
      )}

      {shown.map((c) => (
        <ConflictCard
          key={c.conflictId}
          conflict={c}
          busy={busy.has(c.conflictId)}
          note={cardNotes.get(c.conflictId)}
          onResolve={(keep) => resolve(c, keep)}
        />
      ))}

      {total > limit && (
        <button type="button" className="secondary" onClick={() => setLimit((n) => n + PAGE)}>
          Show {Math.min(PAGE, total - limit)} more ({total - limit} hidden)
        </button>
      )}
    </section>
  );
}

interface CardProps {
  conflict: ConflictView;
  busy: boolean;
  note?: Note;
  onResolve: (keep: Keep) => void;
}

function ConflictCard({ conflict: c, busy, note, onResolve }: CardProps) {
  const changed = new Set(c.changedFields);
  const headingId = `conflict-${c.conflictId}`;
  // The list query compares the version saved with the conflict to the record's
  // version now. If they differ, the "Current" column is out of date.
  const outdated = c.currentVersion !== c.existingVersion;

  return (
    <article className="conflict" aria-labelledby={headingId}>
      <header className="conflict-header">
        <h3 id={headingId}>Record #{c.recordId}</h3>
        <span className="conflict-meta">
          from <strong>{c.filename}</strong> · {new Date(c.createdAt).toLocaleString()} ·{' '}
          {c.changedFields.length} field{c.changedFields.length === 1 ? '' : 's'} differ
        </span>
      </header>

      {outdated && !note && (
        <p className="message warning">
          This record has been changed since this upload. Choosing an option will first load the latest version for you
          to check.
        </p>
      )}
      {note && (
        <p className={`message ${note.tone}`} role={note.tone === 'error' ? 'alert' : undefined}>
          {note.text}
        </p>
      )}

      <div className="table-wrap">
        <table className="diff">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Current (saved)</th>
              <th scope="col">Incoming ({c.filename})</th>
            </tr>
          </thead>
          <tbody>
            {COMPARED_FIELDS.map((field) => {
              const isChanged = changed.has(field);
              return (
                <tr key={field} className={isChanged ? 'changed' : undefined}>
                  <th scope="row">
                    {FIELD_LABELS[field]}
                    {isChanged && <span className="badge">changed</span>}
                  </th>
                  <td data-label="Current" className={isChanged ? 'old' : undefined}>
                    {show(field, c.existing[field])}
                  </td>
                  <td data-label="Incoming" className={isChanged ? 'new' : undefined}>
                    {show(field, c.incoming[field])}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="conflict-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => onResolve('existing')}
          aria-label={`Keep current version of record ${c.recordId}`}
        >
          Keep current
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onResolve('incoming')}
          aria-label={`Use incoming version of record ${c.recordId}`}
        >
          Use incoming
        </button>
        {busy && <span className="loading">Saving…</span>}
      </div>
    </article>
  );
}

/** Bodies store line breaks as the two characters "\n"; show them as real line breaks. */
function show(field: ComparedField, value: string | number) {
  return field === 'body' ? displayBody(String(value)) : String(value);
}
