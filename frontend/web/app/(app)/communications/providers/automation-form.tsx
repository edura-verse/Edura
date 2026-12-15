'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';

interface Auto {
  feeBeforeDays: number[];
  feeAfterDays: number[];
  feeChannels: string[];
  absenceChannels: string[];
  feeWhatsappTemplateId: string | null;
  absenceWhatsappTemplateId: string | null;
  reminderHour: number;
}
const CH = [
  ['email', 'Email'],
  ['sms', 'SMS'],
  ['whatsapp', 'WhatsApp'],
] as const;
const days = (v: FormDataEntryValue | null) =>
  String(v ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean)
    .map(Number);

/** Fee reminders N days before and after the due date, and the channels used for absence alerts. */
export function AutomationForm({
  initial,
  whatsapp,
}: {
  initial: Auto | null;
  whatsapp: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const a = initial ?? {
    feeBeforeDays: [],
    feeAfterDays: [],
    feeChannels: [],
    absenceChannels: [],
    feeWhatsappTemplateId: null,
    absenceWhatsappTemplateId: null,
    reminderHour: 8,
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const res = await send('PUT', '/communications/automations', {
      feeBeforeDays: days(f.get('before')),
      feeAfterDays: days(f.get('after')),
      feeChannels: f.getAll('fee').map(String),
      absenceChannels: f.getAll('absence').map(String),
      feeWhatsappTemplateId: String(f.get('feeWa') ?? '') || null,
      absenceWhatsappTemplateId: String(f.get('absenceWa') ?? '') || null,
    });
    setBusy(false);
    if (res.ok) {
      setMsg({ ok: true, text: 'Saved.' });
      router.refresh();
    } else setMsg({ ok: false, text: messageFor(res.data) });
  }
  return (
    <form onSubmit={onSubmit} className="form">
      <p className="muted">
        Reminders go to the guardians of students with an unpaid fee at {a.reminderHour}:00 Pakistan
        time, once per voucher per rule. In-app is always included.
      </p>
      <label>
        Remind this many days before the due date{' '}
        <span className="hint">(e.g. 3, 1, 0; leave empty for none)</span>
        <input name="before" defaultValue={a.feeBeforeDays.join(', ')} placeholder="3, 1" />
      </label>
      <label>
        Remind this many days after the due date <span className="hint">(e.g. 3, 7, 14)</span>
        <input name="after" defaultValue={a.feeAfterDays.join(', ')} placeholder="3, 7, 14" />
      </label>
      <fieldset className="choice">
        <legend>Fee reminders also by</legend>
        {CH.map(([v, l]) => (
          <label key={v} className="check">
            <input
              type="checkbox"
              name="fee"
              value={v}
              defaultChecked={a.feeChannels.includes(v)}
            />
            <span>{l}</span>
          </label>
        ))}
      </fieldset>
      <label>
        WhatsApp template for fee reminders <span className="hint">(needed for WhatsApp)</span>
        <select name="feeWa" defaultValue={a.feeWhatsappTemplateId ?? ''}>
          <option value="">— none —</option>
          {whatsapp.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <fieldset className="choice">
        <legend>Absence alerts to guardians also by</legend>
        {CH.map(([v, l]) => (
          <label key={v} className="check">
            <input
              type="checkbox"
              name="absence"
              value={v}
              defaultChecked={a.absenceChannels.includes(v)}
            />
            <span>{l}</span>
          </label>
        ))}
      </fieldset>
      <label>
        WhatsApp template for absence alerts <span className="hint">(needed for WhatsApp)</span>
        <select name="absenceWa" defaultValue={a.absenceWhatsappTemplateId ?? ''}>
          <option value="">— none —</option>
          {whatsapp.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      </div>
    </form>
  );
}
