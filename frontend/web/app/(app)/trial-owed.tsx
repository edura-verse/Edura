'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { messageFor, send } from '../../lib/client';
import { Icon } from '../icons';

export interface Owed {
  campusId: string;
  campus: string;
  userIds: string[];
}

/** The most students one quote can hold (the quote API's limit). */
const QUOTE_MAX = 200;
const SEEN = 'edura.trial-owed-seen';
const students = (n: number) => `${n} student${n === 1 ? '' : 's'}`;

/** Makes the quote for one campus's students and opens it. */
function useMakeQuote() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function make(o: Owed, after?: () => void) {
    setBusy(true);
    setErr(null);
    const r = await send('POST', '/quotes', {
      existing: o.userIds.slice(0, QUOTE_MAX),
      campusId: o.campusId,
    });
    setBusy(false);
    if (!r.ok) return setErr(messageFor(r.data.code));
    after?.();
    router.push(`/quotes/${String(r.data.id)}`);
    router.refresh();
  }
  return { make, busy, err };
}

/** After the free trial: once per browser session, asks the super admin to pay. Nobody is locked out. */
export function TrialOwedPrompt() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const [owed, setOwed] = useState<Owed[]>([]);
  const { make, busy, err } = useMakeQuote();

  useEffect(() => {
    try {
      if (sessionStorage.getItem(SEEN)) return;
    } catch {
      // Storage blocked: ask anyway.
    }
    fetch('/api/quotes/trial-owed', { credentials: 'same-origin' })
      .then((res) => (res.ok ? res.json() : []))
      .then((x: Owed[]) => {
        if (!x.length) return;
        try {
          sessionStorage.setItem(SEEN, '1');
        } catch {
          // Storage blocked: it will ask again on the next page load.
        }
        setOwed(x);
        dialog.current?.showModal();
      })
      .catch(() => {});
  }, []);

  const n = owed.reduce((sum, o) => sum + o.userIds.length, 0);
  const only = owed.length === 1 ? owed[0] : undefined;
  return (
    <dialog ref={dialog} className="modal mfa-prompt" aria-labelledby="trial-owed-title">
      <span className="mfa-prompt-icon" aria-hidden="true">
        <Icon name="fees" size={28} />
      </span>
      <h2 id="trial-owed-title">{students(n)} to pay for</h2>
      <p>
        They were enrolled free during your trial, which has ended. They can still sign in. Make a
        quote for them and pay it.
      </p>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <div className="mfa-prompt-actions">
        <button type="button" className="btn ghost" onClick={() => dialog.current?.close()}>
          Later
        </button>
        <button
          type="button"
          className="btn"
          disabled={busy}
          onClick={() => {
            if (only) void make(only, () => dialog.current?.close());
            else {
              // More than one campus: a quote is per campus, chosen on the Quotes page.
              dialog.current?.close();
              router.push('/quotes');
            }
          }}
        >
          {only ? 'Make the quote' : 'Open quotes'}
        </button>
      </div>
    </dialog>
  );
}

/** On the Quotes page: the trial students still on no quote, one row for each campus. */
export function TrialOwedCard({ owed }: { owed: Owed[] }) {
  const { make, busy, err } = useMakeQuote();
  return (
    <section className="card card-body stack-sm">
      <h2>Enrolled free during the trial</h2>
      {owed.map((o) => (
        <div className="row" key={o.campusId}>
          <span>
            {o.campus} · {students(o.userIds.length)}
          </span>
          <button type="button" className="btn small" disabled={busy} onClick={() => make(o)}>
            Create quote
          </button>
        </div>
      ))}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </section>
  );
}
