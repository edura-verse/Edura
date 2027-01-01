'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { FileField } from '../../../(app)/file-field';
import { portalMessage, portalSend } from '../../portal-client';

const MAX_BYTES = 500 * 1024;

export function SettingsForm({
  slug,
  initial,
}: {
  slug: string;
  initial: {
    paymentContact: string | null;
    paymentInstructions: string | null;
    paymentQr: string | null;
  };
}) {
  const router = useRouter();
  const [qr, setQr] = useState<string | null | undefined>(undefined); // undefined = unchanged
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const shown = qr === undefined ? initial.paymentQr : qr;

  function pick(file: File | undefined) {
    setMsg(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > MAX_BYTES)
      return setMsg({ ok: false, text: 'Choose a PNG or JPEG image under 500 KB.' });
    const r = new FileReader();
    r.onload = () => setQr(String(r.result));
    r.readAsDataURL(file);
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim() || null;
    const { ok, data } = await portalSend(slug, 'PUT', 'settings', {
      paymentContact: text('contact'),
      paymentInstructions: text('instructions'),
      ...(qr === undefined ? {} : { paymentQr: qr }),
    });
    setMsg(ok ? { ok: true, text: 'Saved.' } : { ok: false, text: portalMessage(data.code) });
    if (ok) router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Payment QR code
        <FileField accept="image/png,image/jpeg" onChange={(e) => pick(e.target.files?.[0])} />
      </label>
      {shown ? (
        <div className="stack-sm">
          {/* biome-ignore lint/performance/noImgElement: a data URL preview, not a static asset */}
          <img src={shown} alt="Payment QR code" style={{ maxWidth: 260, borderRadius: 12 }} />
          <button type="button" className="btn secondary fit" onClick={() => setQr(null)}>
            Remove QR code
          </button>
        </div>
      ) : (
        <p className="muted">No QR code yet.</p>
      )}
      <label>
        Contact number
        <input
          name="contact"
          defaultValue={initial.paymentContact ?? ''}
          maxLength={120}
          placeholder="0320 7295899"
        />
      </label>
      <label>
        Instructions
        <textarea
          name="instructions"
          rows={3}
          maxLength={1000}
          defaultValue={initial.paymentInstructions ?? ''}
          placeholder="Scan the QR code to pay, then send a screenshot with your quote number."
        />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <button type="submit" className="btn">
        Save
      </button>
    </form>
  );
}
