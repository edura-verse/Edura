'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { hintProps } from '../../../../lib/hints';
import { DateInput } from '../../../date-input';
import { InfoHint } from '../../info-hint';
import { CampusChoice } from '../../kit';
import { type PickStudent, StudentPicker } from '../../student-picker';

export function VoucherForm({ students }: { students: PickStudent[] }) {
  const router = useRouter();
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [charges, setCharges] = useState<{ key: number; label: string; amount: string }[]>([]);
  const [lateMode, setLateMode] = useState('');
  const setCharge = (key: number, patch: { label?: string; amount?: string }) =>
    setCharges((cs) => cs.map((c) => (c.key === key ? { ...c, ...patch } : c)));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!all && picked.size === 0) {
      setError('Choose at least one student.');
      return;
    }
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const { ok, data } = await send('POST', '/fees/vouchers', {
      title: String(f.get('title') ?? ''),
      amountPkr: Number(f.get('amount')),
      dueOn: String(f.get('due') ?? ''),
      charges: charges.map((c) => ({ label: c.label.trim(), amountPkr: Number(c.amount) })),
      ...(lateMode ? { lateFee: { mode: lateMode, amountPkr: Number(f.get('lateFee')) } } : {}),
      ...(all ? { allActive: true } : { studentUserIds: [...picked] }),
      ...(f.get('campusId') ? { campusId: String(f.get('campusId')) } : {}),
    });
    setBusy(false);
    if (ok) router.replace('/fees');
    else
      setError(
        messageFor(data.code, { STUDENT_NOT_ACTIVE: 'There are no active students to bill yet.' }),
      );
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <CampusChoice kind="one" />
      <label>
        Voucher title
        <input
          name="title"
          placeholder="e.g. Tuition fee, January"
          minLength={2}
          maxLength={120}
          required
        />
      </label>
      <label>
        Amount per student (PKR), before extra charges
        <input name="amount" type="number" min={1} max={10000000} step={1} required />
      </label>
      <label>
        Due date
        <DateInput name="due" required />
      </label>
      <fieldset className="choice">
        <legend>Extra charges</legend>
        <p className="muted">
          Anything added on top, such as air conditioning in summer. Each is listed on the voucher.
        </p>
        {charges.map((c, i) => (
          <div className="inline-form" key={c.key}>
            <label>
              Charge {i + 1}
              <input
                value={c.label}
                onChange={(e) => setCharge(c.key, { label: e.target.value })}
                placeholder="e.g. Air conditioning"
                minLength={2}
                maxLength={60}
                required
              />
            </label>
            <label>
              Amount (PKR)
              <input
                type="number"
                value={c.amount}
                onChange={(e) => setCharge(c.key, { amount: e.target.value })}
                min={1}
                max={10000000}
                step={1}
                required
              />
            </label>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setCharges((cs) => cs.filter((x) => x.key !== c.key))}
              {...hintProps('fees.charge.remove')}
            >
              Remove
            </button>
          </div>
        ))}
        {charges.length < 20 && (
          <div>
            <button
              type="button"
              className="btn secondary"
              {...hintProps('fees.charge.add')}
              onClick={() =>
                setCharges((cs) => [...cs, { key: Date.now(), label: '', amount: '' }])
              }
            >
              Add a charge
            </button>
          </div>
        )}
      </fieldset>
      <label>
        Late fee
        <select value={lateMode} onChange={(e) => setLateMode(e.target.value)}>
          <option value="">No late fee</option>
          <option value="once">One-time amount</option>
          <option value="day">Per day late</option>
          <option value="week">Per week late</option>
          <option value="month">Per month late</option>
        </select>
      </label>
      {lateMode && (
        <label>
          Late fee {lateMode === 'once' ? '' : `per ${lateMode} `}(PKR)
          <input name="lateFee" type="number" min={1} max={10000000} step={1} required />
          <small className="muted">
            Added by itself after the due date, until the voucher is paid in full.
          </small>
        </label>
      )}
      <fieldset className="choice">
        <legend>Who is billed</legend>
        <label className="check">
          <input type="radio" checked={all} onChange={() => setAll(true)} />
          <span>All active students ({students.length})</span>
        </label>
        <label className="check">
          <input type="radio" checked={!all} onChange={() => setAll(false)} />
          <span>Choose students</span>
        </label>
      </fieldset>
      {!all && <StudentPicker students={students} picked={picked} onPick={setPicked} />}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button
          type="submit"
          className="btn"
          disabled={busy || students.length === 0}
          {...hintProps('fees.create')}
        >
          {busy ? 'Creating…' : 'Create vouchers'}
        </button>
        <InfoHint id="fees.create" />
        <Link className="btn secondary" href="/fees" {...hintProps('common.cancel')}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
