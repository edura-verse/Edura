'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

const OWN = {
  RESOURCE_NOT_FOUND: 'This quote has changed. Reload the page.',
  QUOTE_LOCKED: 'This quote is approved and can no longer be changed.',
};

/** Super admin: send the quote on to Edura (then pay), or return it to the campus. */
export function OwnerDecision({
  id,
  label,
  canReturn,
}: {
  id: string;
  label: string;
  canReturn: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function go(path: string, body?: unknown) {
    setBusy(true);
    setErr(null);
    const r = await send('POST', `/quotes/${id}/${path}`, body ?? {});
    setBusy(false);
    if (r.ok) router.refresh();
    else setErr(messageFor(r.data.code, OWN));
  }

  return (
    <section className="card card-body stack-sm">
      <h2>Your approval</h2>
      <p className="muted">
        Approving sends {label} to Edura and shows you how to pay. Returning sends it back to the
        campus with your reason.
      </p>
      <div className="row">
        <button type="button" className="btn" disabled={busy} onClick={() => go('forward')}>
          Approve and send to Edura
        </button>
      </div>
      {canReturn && (
        <form
          className="inline-form form"
          onSubmit={(e: FormEvent<HTMLFormElement>) => {
            e.preventDefault();
            void go('return', {
              reason: String(new FormData(e.currentTarget).get('reason') ?? '').trim(),
            });
          }}
        >
          <label>
            Reason to return it
            <input name="reason" required minLength={2} maxLength={500} />
          </label>
          <button type="submit" className="btn secondary" disabled={busy}>
            Return to campus
          </button>
        </form>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </section>
  );
}

/** Withdraws the quote and deletes its pending student accounts. */
export function DeleteQuote({ id, label }: { id: string; label: string }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className="btn secondary danger-text"
        onClick={async () => {
          if (
            !window.confirm(
              `Delete ${label}? Every student on it is removed (their accounts were never paid for).`,
            )
          )
            return;
          const r = await send('DELETE', `/quotes/${id}`);
          if (r.ok) router.replace('/quotes');
          else setErr(messageFor(r.data.code, OWN));
        }}
      >
        Delete quote
      </button>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </>
  );
}
