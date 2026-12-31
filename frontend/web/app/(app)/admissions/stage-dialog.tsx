'use client';

import { type FormEvent, useEffect, useId, useRef, useState } from 'react';
import { messageFor, send } from '../../../lib/client';

interface Who {
  id: string;
  childName: string;
}
/** A stage change that needs a yes: it records a decision, or cancels one. */
export type StageMove =
  | (Who & { kind: 'approve' })
  | (Who & { kind: 'reject' })
  | (Who & {
      kind: 'reopen';
      decision: 'approved' | 'rejected';
      stageId: string;
      stageName: string;
      note?: string;
    });

function words(m: StageMove) {
  if (m.kind === 'approve')
    return {
      title: `Approve ${m.childName}?`,
      body: 'They are offered a place and move to Approved. You can then enrol them as a student.',
      note: 'Note (optional)',
      keep: 'Cancel',
      yes: 'Approve',
      done: `${m.childName} is approved.`,
    };
  if (m.kind === 'reject')
    return {
      title: `Not offer ${m.childName} a place?`,
      body: 'They move to Not offered.',
      note: 'Reason (needed)',
      keep: 'Cancel',
      yes: 'Not offered',
      done: `${m.childName} is marked as not offered a place.`,
    };
  const what = m.decision === 'approved' ? 'approval' : 'refusal';
  return {
    title: `Cancel the ${what}?`,
    body: `${m.childName} ${m.decision === 'approved' ? 'is approved' : 'was not offered a place'}. Moving them to ${m.stageName} cancels that ${what}. The timeline records who did it and when.`,
    note: 'Why (optional)',
    keep: `Keep ${what}`,
    yes: `Cancel ${what}`,
    done: `${m.childName} moved to ${m.stageName}. The ${what} is cancelled.`,
  };
}

export function StageDialog({
  move,
  onClose,
  onDone,
}: {
  move: StageMove | null;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setNote(move?.kind === 'reopen' ? (move.note ?? '') : '');
    setError(null);
    if (move) dialog.current?.showModal();
    else dialog.current?.close();
  }, [move]);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!move) return;
    if (move.kind === 'reject' && !note.trim()) return setError('Give a reason first.');
    setBusy(true);
    setError(null);
    const text = note.trim() || undefined;
    const r =
      move.kind === 'reopen'
        ? await send('POST', `/admissions/enquiries/${move.id}/stage`, {
            stageId: move.stageId,
            note: text,
            reopen: true,
          })
        : await send('POST', `/admissions/enquiries/${move.id}/decision`, {
            decision: move.kind,
            note: text,
          });
    setBusy(false);
    if (!r.ok) return setError(messageFor(r.data));
    onDone(
      r.data.status === 'pending_approval'
        ? `${move.childName}: sent for approval. The enquiry stays where it is until someone else approves it.`
        : words(move).done,
    );
  }

  const w = move && words(move);
  return (
    <dialog ref={dialog} className="modal" aria-labelledby={id} onClose={onClose}>
      {w && (
        <form className="form" onSubmit={submit}>
          <h2 id={id}>{w.title}</h2>
          <p className="muted">{w.body}</p>
          <label>
            {w.note}
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={500}
              rows={2}
            />
          </label>
          {error && (
            <p role="alert" className="alert">
              {error}
            </p>
          )}
          <div className="row wrap">
            <button type="button" className="btn secondary" onClick={onClose}>
              {w.keep}
            </button>
            <button
              type="submit"
              className={move?.kind === 'approve' ? 'btn' : 'btn secondary danger-text'}
              disabled={busy}
            >
              {busy ? 'Saving…' : w.yes}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
