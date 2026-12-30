'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { DateInput } from '../../../date-input';

interface Row {
  name: string;
  description: string;
  weight: string;
}
const START: Row[] = [
  { name: 'Teaching quality', description: '', weight: '40' },
  { name: 'Punctuality and attendance', description: '', weight: '20' },
  { name: 'Teamwork and conduct', description: '', weight: '20' },
  { name: 'Professional growth', description: '', weight: '20' },
];

/** Name, period and weighted criteria. The weights must add up to exactly 100%; the total is shown as you type. */
export function CycleForm({
  cycleId,
  initial,
}: {
  cycleId?: string;
  initial?: { name: string; periodStart: string; periodEnd: string; criteria: Row[] };
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(initial?.criteria ?? START);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = rows.reduce((n, r) => n + (Number(r.weight) || 0), 0);
  const exact = Math.abs(total - 100) < 0.0001;
  const set = (i: number, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    const f = new FormData(e.currentTarget);
    const body = {
      name: String(f.get('name')).trim(),
      periodStart: String(f.get('periodStart')),
      periodEnd: String(f.get('periodEnd')),
      criteria: rows.map((r) => ({
        name: r.name.trim(),
        ...(r.description.trim() ? { description: r.description.trim() } : {}),
        weightPercent: Number(r.weight),
      })),
    };
    const res = cycleId
      ? await send('PUT', `/appraisals/cycles/${cycleId}`, body)
      : await send('POST', '/appraisals/cycles', body);
    setBusy(false);
    if (!res.ok) return setErr(messageFor(res.data));
    if (cycleId) router.refresh();
    else router.push(`/hr/appraisals/${String(res.data.id)}`);
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Cycle name
        <input
          name="name"
          required
          maxLength={100}
          defaultValue={initial?.name}
          placeholder="Annual appraisal 2027"
        />
      </label>
      <label>
        Period starts
        <DateInput name="periodStart" required defaultValue={initial?.periodStart} />
      </label>
      <label>
        Period ends
        <DateInput name="periodEnd" required defaultValue={initial?.periodEnd} />
      </label>
      <h3>Criteria</h3>
      {rows.map((r, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional and have no id until saved
        <div key={i} className="row">
          <label>
            Criterion
            <input
              required
              maxLength={100}
              value={r.name}
              onChange={(e) => set(i, { name: e.target.value })}
            />
          </label>
          <label>
            What it covers (optional)
            <input
              maxLength={300}
              value={r.description}
              onChange={(e) => set(i, { description: e.target.value })}
            />
          </label>
          <label>
            Weight (%)
            <input
              type="number"
              required
              min={0.01}
              max={100}
              step="0.01"
              value={r.weight}
              onChange={(e) => set(i, { weight: e.target.value })}
            />
          </label>
          {rows.length > 1 && (
            <button
              type="button"
              className="btn small secondary"
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
            >
              Remove
            </button>
          )}
        </div>
      ))}
      <div className="row">
        <button
          type="button"
          className="btn small secondary"
          disabled={rows.length >= 20}
          onClick={() => setRows([...rows, { name: '', description: '', weight: '' }])}
        >
          Add a criterion
        </button>
        <span role="status" className={exact ? 'status ok' : 'status warn'}>
          Weights add up to {Number(total.toFixed(2))}%{exact ? '' : ': they must be exactly 100%'}
        </span>
      </div>
      {err && (
        <p role="alert" className="alert">
          {err}
        </p>
      )}
      <button className="btn" type="submit" disabled={busy || !exact}>
        {busy ? 'Saving…' : cycleId ? 'Save changes' : 'Create cycle'}
      </button>
    </form>
  );
}
