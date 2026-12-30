'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { Combobox } from '../../../combobox';
import { DateInput } from '../../../date-input';
import { personChoices } from '../../person-choices';

export function DelegationForm({ people }: { people: { userId: string; name: string }[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    setBusy(true);
    setMsg(null);
    const res = await send('POST', '/approvals/delegations', {
      toUserId: f.get('toUserId'),
      fromDate: f.get('fromDate'),
      toDate: f.get('toDate'),
    });
    setBusy(false);
    if (!res.ok) return setMsg({ ok: false, text: messageFor(res.data.code) });
    form.reset();
    setMsg({ ok: true, text: 'Saved. They can now decide for you on those days.' });
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="inline-form form card card-body">
      {/* biome-ignore lint/a11y/noLabelWithoutControl: the picker inside is the control */}
      <label>
        Who decides for me
        <Combobox name="toUserId" required options={personChoices(people)} />
      </label>
      <label>
        From
        <DateInput name="fromDate" required />
      </label>
      <label>
        Until
        <DateInput name="toDate" required />
      </label>
      <button className="btn" type="submit" disabled={busy}>
        {busy ? '…' : 'Hand over'}
      </button>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'hint' : 'alert'}>
          {msg.text}
        </p>
      )}
    </form>
  );
}
