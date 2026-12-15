'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

/** Approve, reject (reason required), withdraw and note on one request. The API decides who may. */
export function DecideBox({
  id,
  canDecide,
  canCancel,
  isOwn,
  cannotDecide,
}: {
  id: string;
  canDecide: boolean;
  canCancel: boolean;
  isOwn: boolean;
  cannotDecide: string | null;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [rejecting, setRejecting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function act(path: string, body: Record<string, string>) {
    setBusy(true);
    setErr(null);
    const res = await send('POST', `/approvals/${id}/${path}`, body);
    setBusy(false);
    if (!res.ok) return setErr(messageFor(res.data.code));
    setNote('');
    setRejecting(false);
    router.refresh();
  }

  function onReject(e: FormEvent) {
    e.preventDefault();
    if (note.trim().length < 3) return setErr('Write a reason of at least 3 characters.');
    void act('reject', { reason: note.trim() });
  }

  if (!canDecide && !canCancel) {
    return cannotDecide && cannotDecide !== 'APPROVAL_NOT_PENDING' && !isOwn ? (
      <p className="hint">{messageFor(cannotDecide)}</p>
    ) : null;
  }
  return (
    <section className="card card-body stack" aria-label="Your decision">
      <h2>Your decision</h2>
      {canDecide && !rejecting && (
        <>
          <label>
            Note (optional)
            <textarea
              value={note}
              maxLength={500}
              rows={2}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => act('approve', note.trim() ? { note: note.trim() } : {})}
            >
              {busy ? '…' : 'Approve'}
            </button>
            <button
              type="button"
              className="btn secondary danger-text"
              disabled={busy}
              onClick={() => setRejecting(true)}
            >
              Reject
            </button>
          </div>
        </>
      )}
      {canDecide && rejecting && (
        <form onSubmit={onReject} className="stack">
          <label>
            Why are you rejecting this? (the requester will see it)
            <textarea
              required
              minLength={3}
              maxLength={500}
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="row">
            <button type="submit" className="btn" disabled={busy}>
              {busy ? '…' : 'Reject request'}
            </button>
            <button type="button" className="btn secondary" onClick={() => setRejecting(false)}>
              Back
            </button>
          </div>
        </form>
      )}
      {canCancel && (
        <div className="row">
          <button
            type="button"
            className="btn small secondary danger-text"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Withdraw this request?'))
                void act('cancel', note.trim() ? { reason: note.trim() } : {});
            }}
          >
            Withdraw request
          </button>
        </div>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </section>
  );
}
