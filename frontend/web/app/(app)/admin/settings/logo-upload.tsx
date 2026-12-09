'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

const OWN = {
  UNSUPPORTED_MEDIA_TYPE: 'Use a PNG or JPEG image.',
  PAYLOAD_TOO_LARGE: 'The logo must be 500 KB or smaller.',
};

/** The school logo printed on fee vouchers: sent as raw bytes, checked by the server. */
export function LogoUpload({ hasLogo }: { hasLogo: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  async function pick(file: File | undefined) {
    if (!file) return;
    if (file.size > 500 * 1024) return setErr(OWN.PAYLOAD_TOO_LARGE);
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch('/api/settings/logo', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      if (res.ok) {
        setVersion(Date.now());
        router.refresh();
      } else {
        const data = (await res.json().catch(() => ({}))) as { code?: string };
        setErr(messageFor(data, OWN));
      }
    } catch {
      setErr(messageFor('NETWORK'));
    }
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('DELETE', '/settings/logo');
    setBusy(false);
    if (ok) router.refresh();
    else setErr(messageFor(data.code));
  }

  return (
    <div className="stack-sm">
      <span className="label">Organization logo</span>
      {hasLogo ? (
        // biome-ignore lint/performance/noImgElement: a private, same-origin image the API serves.
        <img
          src={`/api/settings/logo?v=${version}`}
          alt="Current organization logo"
          style={{ maxHeight: 72, maxWidth: 200, objectFit: 'contain' }}
        />
      ) : (
        <p className="muted">No logo yet. Vouchers print the organization name without one.</p>
      )}
      <div className="row">
        <label className="btn secondary small upload-pick">
          {busy ? 'Uploading…' : hasLogo ? 'Replace logo' : 'Upload logo'}
          <input
            type="file"
            accept="image/png,image/jpeg"
            disabled={busy}
            onChange={(e) => void pick(e.target.files?.[0])}
          />
        </label>
        {hasLogo && (
          <button type="button" className="btn secondary small" disabled={busy} onClick={remove}>
            Remove
          </button>
        )}
      </div>
      <small className="hint">PNG or JPEG, up to 500 KB. A square logo prints best.</small>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
    </div>
  );
}
