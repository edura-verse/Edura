'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { FileField } from '../../file-field';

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
export function DeleteQuote({
  id,
  label,
  enrolled,
}: {
  id: string;
  label: string;
  /** Some are in school already (enrolled free during the trial): those are kept. */
  enrolled: boolean;
}) {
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
              enrolled
                ? `Delete ${label}? Students enrolled free during the trial stay and can still sign in; you are asked to pay for them again. Any student still waiting for payment is removed.`
                : `Delete ${label}? Every student on it is removed (their accounts were never paid for).`,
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

const PROOF_MAX = 2 * 1024 * 1024;
const PROOF_ERRORS: Record<string, string> = {
  PAYLOAD_TOO_LARGE: 'That file is over 2 MB. Upload a smaller one.',
  UNSUPPORTED_MEDIA_TYPE: 'Upload a PNG or JPEG screenshot, or a PDF.',
  RESOURCE_NOT_FOUND: 'This quote is no longer waiting for payment. Reload the page.',
};

/** Super admin: the screenshot or PDF of the payment, kept on the quote for Edura. */
export function ProofUpload({ id, uploadedOn }: { id: string; uploadedOn: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function upload(file: File) {
    setErr(null);
    if (file.size > PROOF_MAX) return setErr(PROOF_ERRORS.PAYLOAD_TOO_LARGE as string);
    setBusy(true);
    try {
      const res = await fetch(`/api/quotes/${id}/proof`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      if (res.ok) router.refresh();
      else {
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        setErr(messageFor(body.code, PROOF_ERRORS));
      }
    } catch {
      setErr(messageFor('NETWORK'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack-sm">
      <label>
        Proof of payment (PNG, JPEG or PDF, up to 2 MB)
        <FileField
          accept="image/png,image/jpeg,application/pdf"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
        />
      </label>
      <p role="status" className="muted">
        {busy
          ? 'Uploading…'
          : uploadedOn && (
              <>
                Uploaded {uploadedOn} ·{' '}
                <a href={`/api/quotes/${id}/proof`} target="_blank" rel="noreferrer">
                  View
                </a>
              </>
            )}
      </p>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}

/** Free trial with places left: enrol this quote's students without paying. */
export function TakeFree({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card card-body stack-sm">
      <h2>Your free trial has places for these students</h2>
      <p>
        Enrol them now without paying. This quote is withdrawn; you are asked to pay after the trial
        ends.
      </p>
      <button
        type="button"
        className="btn fit"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          const r = await send('POST', `/quotes/${id}/free`, {});
          if (r.ok) router.replace('/students');
          else {
            setBusy(false);
            setErr(messageFor(r.data.code, OWN));
          }
        }}
      >
        Enrol free during trial
      </button>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </section>
  );
}
