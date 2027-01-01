'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState } from 'react';
import { messageFor, send } from '../../../lib/client';
import { DateInput } from '../../date-input';
import { FileField } from '../file-field';

export interface LeaveType {
  id: string;
  name: string;
  paid: boolean;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
}

/** Apply for leave. The idempotency key is made once when the form opens, so a double click or a retry makes one application. */
export function LeaveApplyForm({
  types,
  today,
  submit = 'Apply for leave',
  manage = false,
}: {
  types: LeaveType[];
  today: string;
  submit?: string;
  /** The person can add leave types themselves, so is not told to ask someone. */
  manage?: boolean;
}) {
  const router = useRouter();
  const key = useRef(crypto.randomUUID());
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [half, setHalf] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const type = types.find((t) => t.id === typeId);
  const single = from === to;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const f = new FormData(e.currentTarget);
    let documentFileId: string | undefined;
    const file = f.get('file');
    if (file instanceof File && file.size) {
      try {
        const up = await fetch(`/api/me/leave/documents?name=${encodeURIComponent(file.name)}`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/octet-stream' },
          body: file,
        });
        const data = (await up.json().catch(() => ({}))) as { id?: string; code?: string };
        if (!up.ok || !data.id) {
          setErr(messageFor(data));
          setBusy(false);
          return;
        }
        documentFileId = data.id;
      } catch {
        setErr(messageFor('NETWORK'));
        setBusy(false);
        return;
      }
    }
    const reason = String(f.get('reason') ?? '').trim();
    const res = await send('POST', '/me/leave/applications', {
      leaveTypeId: typeId,
      from,
      to,
      halfDay: half && single,
      ...(reason ? { reason } : {}),
      ...(documentFileId ? { documentFileId } : {}),
      idempotencyKey: key.current,
    });
    setBusy(false);
    if (res.ok) router.push('/leave');
    else setErr(messageFor(res.data));
  }

  if (!types.length)
    return (
      <p className="empty-state card">
        {manage
          ? 'No leave types are set up yet. Add them under HR, then Leave Types.'
          : 'No leave types are set up yet. Ask HR or an administrator to add them.'}
      </p>
    );
  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Leave type
        <select value={typeId} onChange={(e) => setTypeId(e.target.value)} required>
          {types.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
              {t.paid ? '' : ' (unpaid)'}
            </option>
          ))}
        </select>
      </label>
      <label>
        From
        <DateInput
          value={from}
          required
          onChange={(v) => {
            setFrom(v);
            if (to < v) setTo(v);
          }}
        />
      </label>
      <label>
        To
        <DateInput value={to} min={from} required onChange={setTo} />
      </label>
      {type?.halfDayAllowed && single && (
        <label className="check">
          <input
            className="switch"
            type="checkbox"
            checked={half}
            onChange={(e) => setHalf(e.target.checked)}
          />
          Half day only
        </label>
      )}
      <label>
        Reason (optional)
        <textarea name="reason" rows={3} maxLength={500} />
      </label>
      {type?.documentAfterDays !== null && type?.documentAfterDays !== undefined && (
        <label>
          Supporting document
          <FileField name="file" accept="image/*,application/pdf" />
          <span className="hint">
            Needed when the leave is longer than {type.documentAfterDays} day
            {type.documentAfterDays === 1 ? '' : 's'}, for example a medical certificate.
          </span>
        </label>
      )}
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <button className="btn" type="submit" disabled={busy}>
        {busy ? 'Sending…' : submit}
      </button>
    </form>
  );
}
