'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';

export function CertificateAction({
  pathwayId,
  eligible,
  certificate,
}: {
  pathwayId: string;
  eligible: boolean;
  certificate: { id: string; serial: string } | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <section className="card">
      <div className="card-body stack-sm">
        <h2>Certificate</h2>
        {certificate ? (
          <>
            <p>
              You earned this certificate. Serial <strong>{certificate.serial}</strong>.
            </p>
            <div className="row">
              <Link className="btn" href={`/learn/certificate/${certificate.id}`}>
                Open and print
              </Link>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              {eligible
                ? 'You have finished every lesson and reached the pass mark.'
                : 'Finish every lesson and reach the pass mark to earn your certificate.'}
            </p>
            <div className="row">
              <button
                type="button"
                className="btn"
                disabled={!eligible || busy}
                onClick={async () => {
                  setBusy(true);
                  setErr(null);
                  const { ok, data } = await send(
                    'POST',
                    `/pathways/mine/${pathwayId}/certificate`,
                  );
                  setBusy(false);
                  if (ok) router.refresh();
                  else setErr(messageFor(data.code as string | undefined));
                }}
              >
                {busy ? 'Creating…' : 'Get my certificate'}
              </button>
            </div>
          </>
        )}
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
      </div>
    </section>
  );
}
