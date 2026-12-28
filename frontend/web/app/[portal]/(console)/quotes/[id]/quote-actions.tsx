'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { portalMessage, portalSend } from '../../../portal-client';

/** Approve (payment received), return to the school, or delete. Approved quotes are locked. */
export function QuoteActions({
  slug,
  id,
  canDecide,
}: {
  slug: string;
  id: string;
  canDecide: boolean;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(method: 'POST' | 'DELETE', path: string, body?: unknown, done?: string) {
    setBusy(true);
    setMsg(null);
    const { ok, data } = await portalSend(slug, method, path, body);
    setBusy(false);
    if (!ok) return setMsg({ ok: false, text: portalMessage(data.code) });
    if (method === 'DELETE') return router.replace(`/${slug}/quotes`);
    setMsg({ ok: true, text: done ?? 'Done.' });
    router.refresh();
  }

  const onApprove = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void act(
      'POST',
      `quotes/${id}/approve`,
      {
        paymentReference: String(f.get('ref') ?? '').trim(),
        note: String(f.get('note') ?? '').trim() || undefined,
      },
      'Approved. The students and their guardians can sign in now.',
    );
  };
  const onReturn = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
    void act('POST', `quotes/${id}/return`, { reason }, 'Returned to the organization.');
  };

  return (
    <div className="grid-2">
      {canDecide && (
        <form onSubmit={onApprove} className="form card card-body">
          <h2>Payment received: approve</h2>
          <label>
            Payment reference
            <input
              name="ref"
              required
              minLength={2}
              maxLength={120}
              placeholder="NayaPay transaction ID"
            />
          </label>
          <label>
            Note <span className="hint">(optional)</span>
            <input name="note" maxLength={500} />
          </label>
          <button type="submit" className="btn" disabled={busy}>
            Approve and activate students
          </button>
        </form>
      )}
      <div className="stack-sm">
        {canDecide && (
          <form onSubmit={onReturn} className="form card card-body">
            <h2>Return to the organization</h2>
            <label>
              Reason
              <input
                name="reason"
                required
                minLength={2}
                maxLength={500}
                placeholder="e.g. payment not received"
              />
            </label>
            <button type="submit" className="btn secondary" disabled={busy}>
              Return
            </button>
          </form>
        )}
        <button
          type="button"
          className="btn danger"
          disabled={busy}
          onClick={() => {
            if (
              confirm('Delete this quote and its pending student accounts? This cannot be undone.')
            )
              void act('DELETE', `quotes/${id}`);
          }}
        >
          Delete quote
        </button>
        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
            {msg.text}
          </p>
        )}
      </div>
    </div>
  );
}
