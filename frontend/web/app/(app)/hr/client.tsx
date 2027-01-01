'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { FileField } from '../file-field';

/** A button that first asks for a short written reason (rejecting leave, waiving a clearance item) and sends it as `note`. */
export function PromptButton({
  label,
  endpoint,
  question,
  body,
  tone,
}: {
  label: string;
  endpoint: string;
  question: string;
  /** Fixed fields sent with the note. */
  body?: Record<string, unknown>;
  tone?: 'danger';
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <>
      <button
        type="button"
        className={tone === 'danger' ? 'btn small secondary danger-text' : 'btn small secondary'}
        disabled={busy}
        onClick={async () => {
          const note = window.prompt(question)?.trim();
          if (!note) return;
          setBusy(true);
          setErr(null);
          const res = await send('POST', endpoint, { ...body, note });
          setBusy(false);
          if (res.ok) router.refresh();
          else setErr(messageFor(res.data));
        }}
      >
        {busy ? '…' : label}
      </button>
      {err && (
        <span role="alert" className="alert inline-alert">
          {err}
        </span>
      )}
    </>
  );
}

/** Raw bytes to the HR document endpoint: an image or a PDF, with a type and a title. */
export function UploadDocument({ userId }: { userId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const file = f.get('file');
    if (!(file instanceof File) || !file.size)
      return setMsg({ ok: false, text: 'Choose a file first.' });
    setBusy(true);
    setMsg(null);
    const q = new URLSearchParams({
      type: String(f.get('type')),
      title: String(f.get('title')).trim(),
      name: file.name,
    });
    try {
      const res = await fetch(`/api/hr/staff/${userId}/documents?${q}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      const data = (await res.json().catch(() => ({}))) as { code?: string };
      if (res.ok) {
        setMsg({ ok: true, text: 'Document added.' });
        form.reset();
        router.refresh();
      } else setMsg({ ok: false, text: messageFor(data) });
    } catch {
      setMsg({ ok: false, text: messageFor('NETWORK') });
    }
    setBusy(false);
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Type
        <select name="type" defaultValue="cnic">
          <option value="cnic">CNIC</option>
          <option value="degree">Degree or certificate</option>
          <option value="contract">Contract</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Title
        <input name="title" required maxLength={120} placeholder="e.g. CNIC front and back" />
      </label>
      <label>
        File (image or PDF)
        <FileField name="file" accept="image/*,application/pdf" required />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'alert ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <button className="btn" type="submit" disabled={busy}>
        {busy ? 'Uploading…' : 'Add document'}
      </button>
    </form>
  );
}
