'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';
import { CampusChoice } from '../../kit';
import { type PickStudent, StudentPicker } from '../../student-picker';

export function VoucherForm({ students }: { students: PickStudent[] }) {
  const router = useRouter();
  const [all, setAll] = useState(true);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
        Amount per student (PKR)
        <input name="amount" type="number" min={1} max={10000000} step={1} required />
      </label>
      <label>
        Due date
        <DateInput name="due" required />
      </label>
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
        <button type="submit" className="btn" disabled={busy || students.length === 0}>
          {busy ? 'Creating…' : 'Create vouchers'}
        </button>
        <Link className="btn secondary" href="/fees">
          Cancel
        </Link>
      </div>
    </form>
  );
}
