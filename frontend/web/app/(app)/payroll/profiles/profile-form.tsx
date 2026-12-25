'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { fieldProblems, messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';

// os-s4: a new salary profile for one person. A change of pay is a new row from its date; the old
// ones stay as history. The structure's components are shown so a person's own amount can replace
// the default for any of them.

export interface FormComponent {
  id: string;
  name: string;
  kind: string;
  calc: string;
  amountMinor: number | null;
  bps: number | null;
}
export interface FormStructure {
  id: string;
  name: string;
  componentIds: string[];
}
export interface Current {
  structureId: string | null;
  basicMinor: number;
  bankName: string | null;
  overrides: Record<string, { amountMinor?: number | null; bps?: number | null }>;
}

const rupees = (minor: number) => String(minor / 100);

export function ProfileForm({
  userId,
  campusId,
  structures,
  components,
  current,
  today,
}: {
  userId: string;
  campusId: string | null;
  structures: FormStructure[];
  components: FormComponent[];
  current: Current | null;
  today: string;
}) {
  const router = useRouter();
  const [structureId, setStructureId] = useState(current?.structureId ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const picked = structures.find((s) => s.id === structureId);
  // Only a fixed amount, a per-unit amount or a percentage can be given a person's own value.
  const editable = (picked?.componentIds ?? [])
    .map((id) => components.find((c) => c.id === id))
    .filter((c): c is FormComponent => !!c && (c.amountMinor != null || c.bps != null));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const f = new FormData(e.currentTarget);
    const text = (k: string) => String(f.get(k) ?? '').trim();
    const overrides: Record<string, { amountMinor?: number; bps?: number }> = {};
    for (const c of editable) {
      const v = text(`o:${c.id}`);
      if (v === '') continue;
      overrides[c.id] =
        c.bps != null
          ? { bps: Math.round(Number(v) * 100) }
          : { amountMinor: Math.round(Number(v) * 100) };
    }
    const res = await send('POST', '/payroll/profiles', {
      userId,
      ...(campusId ? { campusId } : {}),
      structureId: structureId || null,
      basicMinor: Math.round(Number(text('basic')) * 100),
      overrides,
      bankName: text('bankName') || null,
      // Left empty the account carries over from the last profile; the box removes it.
      ...(f.get('removeIban') === 'on'
        ? { iban: null }
        : text('iban')
          ? { iban: text('iban') }
          : {}),
      effectiveFrom: text('effectiveFrom'),
      note: text('note') || null,
    });
    setBusy(false);
    if (!res.ok) {
      setMsg({
        ok: false,
        text:
          fieldProblems(res.data, {
            basicMinor: 'Basic pay',
            iban: 'Bank account (IBAN)',
            effectiveFrom: 'Starts on',
          }) ?? messageFor(res.data.code),
      });
      return;
    }
    setMsg({ ok: true, text: 'Saved. The old profile stays in the history below.' });
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Basic pay per month (PKR)
        <input
          name="basic"
          type="number"
          min={0}
          step="0.01"
          required
          defaultValue={current ? rupees(current.basicMinor) : undefined}
        />
      </label>
      <label>
        Salary structure
        <select value={structureId} onChange={(e) => setStructureId(e.target.value)}>
          <option value="">— none (basic pay only) —</option>
          {structures.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </label>
      {editable.length > 0 && (
        <fieldset className="choice">
          <legend>This person's own amounts (leave empty to use the structure's)</legend>
          {editable.map((c) => (
            <label key={c.id}>
              {c.name} {c.bps != null ? '(%)' : '(PKR)'}
              <input
                name={`o:${c.id}`}
                type="number"
                min={0}
                step="0.01"
                placeholder={
                  c.bps != null ? String((c.bps ?? 0) / 100) : rupees(c.amountMinor ?? 0)
                }
                defaultValue={
                  current?.structureId === structureId
                    ? current.overrides[c.id]?.bps != null
                      ? String((current.overrides[c.id]?.bps ?? 0) / 100)
                      : current.overrides[c.id]?.amountMinor != null
                        ? rupees(current.overrides[c.id]?.amountMinor ?? 0)
                        : undefined
                    : undefined
                }
              />
            </label>
          ))}
        </fieldset>
      )}
      <label>
        Bank name <span className="hint">(optional)</span>
        <input name="bankName" maxLength={80} defaultValue={current?.bankName ?? ''} />
      </label>
      <label>
        Bank account (IBAN){' '}
        <span className="hint">
          (optional; needed for the bank transfer file. Leave empty to keep the one already saved)
        </span>
        <input
          name="iban"
          maxLength={40}
          placeholder="PK36SCBL0000001123456702"
          autoComplete="off"
        />
      </label>
      <label className="check">
        <input className="switch" type="checkbox" name="removeIban" />
        <span>Remove the saved bank account</span>
      </label>
      <label>
        Starts on
        <DateInput name="effectiveFrom" required defaultValue={today} />
      </label>
      <label>
        Note <span className="hint">(optional, for example "Annual increment")</span>
        <input name="note" maxLength={300} />
      </label>
      {msg && (
        <p role={msg.ok ? 'status' : 'alert'} className={msg.ok ? 'notice-ok' : 'alert'}>
          {msg.text}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy}>
          {busy ? 'Saving…' : 'Save new profile'}
        </button>
      </div>
    </form>
  );
}
