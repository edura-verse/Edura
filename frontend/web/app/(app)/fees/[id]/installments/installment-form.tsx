'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useMemo, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { pkr } from '../../../../../lib/format';
import { hintProps } from '../../../../../lib/hints';

const addMonths = (iso: string, n: number) => {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(d, last));
  return t.toISOString().slice(0, 10);
};

export function InstallmentForm({
  id,
  balanceMinor,
  today,
}: {
  id: string;
  balanceMinor: number;
  today: string;
}) {
  const router = useRouter();
  const [count, setCount] = useState(3);
  const [first, setFirst] = useState(today);
  const [gap, setGap] = useState(1);
  const [custom, setCustom] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [key] = useState(() => crypto.randomUUID());

  const dates = useMemo(
    () => Array.from({ length: count }, (_, i) => addMonths(first, i * gap)),
    [count, first, gap],
  );
  // Even split in paisa: the remainder goes to the first installments, one paisa each.
  const even = useMemo(() => {
    const base = Math.floor(balanceMinor / count);
    const extra = balanceMinor - base * count;
    return Array.from({ length: count }, (_, i) => base + (i < extra ? 1 : 0));
  }, [balanceMinor, count]);
  const amounts =
    custom && custom.length === count ? custom.map((x) => Math.round(Number(x) * 100)) : even;
  const sum = amounts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (sum !== balanceMinor)
      return setError(`The installments add up to ${pkr(sum)}, but ${pkr(balanceMinor)} is due.`);
    setBusy(true);
    const res = await send('POST', `/fees/vouchers/${id}/installments`, {
      dueDates: dates,
      ...(custom ? { amountsMinor: amounts } : {}),
      idempotencyKey: key,
    });
    setBusy(false);
    if (res.ok) router.push(`/fees/${id}`);
    else setError(messageFor(res.data.code));
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <label>
        Number of installments
        <input
          type="number"
          min={2}
          max={12}
          value={count}
          onChange={(e) => {
            setCount(Math.min(12, Math.max(2, Number(e.target.value) || 2)));
            setCustom(null);
          }}
        />
      </label>
      <label>
        First due date
        <input
          type="date"
          min={today}
          value={first}
          onChange={(e) => setFirst(e.target.value)}
          required
        />
      </label>
      <label>
        Months between installments
        <input
          type="number"
          min={1}
          max={12}
          value={gap}
          onChange={(e) => setGap(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
        />
      </label>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Installment</th>
              <th>Due</th>
              <th>Amount (PKR)</th>
            </tr>
          </thead>
          <tbody>
            {dates.map((d, i) => (
              <tr key={d + String(i)}>
                <td>{i + 1}</td>
                <td>{d}</td>
                <td>
                  <input
                    type="number"
                    min={0.01}
                    step={0.01}
                    aria-label={`Installment ${i + 1} amount`}
                    value={custom ? custom[i] : (even[i] as number) / 100}
                    onChange={(e) => {
                      const next = custom ? [...custom] : even.map((x) => String(x / 100));
                      next[i] = e.target.value;
                      setCustom(next);
                    }}
                  />
                </td>
              </tr>
            ))}
            <tr>
              <th colSpan={2}>Total</th>
              <th>
                {pkr(sum)} of {pkr(balanceMinor)}
              </th>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="muted">
        The original voucher is kept as the record and shows "Moved to installments". Each
        installment is its own voucher with its own number. Payments already received stay where
        they are.
      </p>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button
          type="submit"
          className="btn"
          disabled={busy}
          {...hintProps('fees.installments.split')}
        >
          {busy ? 'Splitting…' : 'Split voucher'}
        </button>
      </div>
    </form>
  );
}
