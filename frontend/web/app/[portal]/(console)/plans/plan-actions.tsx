'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { portalMessage, portalSend } from '../../portal-client';

/** Approve (payment verified) or decline one school's upgrade request. */
export function PlanRequestActions({
  slug,
  institutionId,
  planKey,
}: {
  slug: string;
  institutionId: string;
  /** The plan on screen; approval is refused if the school has changed its request since. */
  planKey: string;
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function act(e: FormEvent<HTMLFormElement>, what: 'approve' | 'decline') {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    setBusy(true);
    setMsg(null);
    const body =
      what === 'approve'
        ? { planKey, paymentReference: text('ref'), note: text('note') || undefined }
        : { reason: text('reason') };
    const { ok, data } = await portalSend(
      slug,
      'POST',
      `plan-requests/${institutionId}/${what}`,
      body,
    );
    setBusy(false);
    if (!ok)
      return setMsg(
        data.code === 'RESOURCE_NOT_FOUND'
          ? 'The organization has changed or withdrawn this request. Reload the page and check it again.'
          : portalMessage(data.code),
      );
    router.refresh();
  }

  return (
    <div className="grid-2">
      <form onSubmit={(e) => act(e, 'approve')} className="form">
        <label>
          Payment reference
          <input name="ref" required minLength={2} maxLength={120} placeholder="Transaction ID" />
        </label>
        <label>
          Note <span className="hint">(optional)</span>
          <input name="note" maxLength={500} />
        </label>
        <button type="submit" className="btn" disabled={busy}>
          Payment verified: approve
        </button>
      </form>
      <form onSubmit={(e) => act(e, 'decline')} className="form">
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
          Decline
        </button>
        {msg && (
          <p role="alert" className="alert">
            {msg}
          </p>
        )}
      </form>
    </div>
  );
}
