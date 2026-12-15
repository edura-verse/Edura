'use client';

import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { fmtDate, pkr } from '../../../../../lib/format';
import { hintProps } from '../../../../../lib/hints';
import { DateInput } from '../../../../date-input';
import { InfoHint } from '../../../info-hint';

interface Alloc {
  voucherId: string;
  voucherNo: number;
  title: string;
  dueOn?: string;
  amountMinor: number;
  balanceAfterMinor: number;
}

export function CollectForm({
  studentId,
  dueMinor,
  today,
}: {
  studentId: string;
  dueMinor: number;
  today: string;
}) {
  const [plan, setPlan] = useState<Alloc[] | null>(null);
  const [receipt, setReceipt] = useState<{ receiptNo: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Made when the page opens: pressing Collect twice records one payment.
  const [key] = useState(() => crypto.randomUUID());

  const body = (f: FormData) => {
    const ref = String(f.get('reference') ?? '').trim();
    return {
      amountMinor: Math.round(Number(f.get('amount')) * 100),
      receivedOn: String(f.get('date')),
      method: String(f.get('method')),
      ...(ref ? { reference: ref } : {}),
    };
  };

  async function show(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const res = await send('POST', `/fees/students/${studentId}/collect/preview`, {
      amountMinor: body(new FormData(e.currentTarget)).amountMinor,
    });
    setBusy(false);
    if (res.ok) setPlan(res.data.allocations as unknown as Alloc[]);
    else
      setError(
        messageFor(res.data.code, {
          FEE_OVERPAYMENT: `That is more than the ${pkr(dueMinor)} due.`,
        }),
      );
  }

  if (receipt)
    return (
      <p role="status" className="notice-ok">
        Recorded under receipt no. {receipt.receiptNo}.{' '}
        <Link href={`/fees/receipts/${receipt.receiptNo}`}>Open the receipt</Link>
      </p>
    );

  return (
    <form onSubmit={show} className="form card card-body" id="collect">
      <label>
        Amount received (PKR)
        <input
          name="amount"
          type="number"
          min={1}
          max={dueMinor / 100}
          step={1}
          defaultValue={dueMinor / 100}
          required
          onChange={() => setPlan(null)}
        />
      </label>
      <label>
        Date received
        <DateInput name="date" max={today} defaultValue={today} required />
      </label>
      <label>
        Method
        <select name="method" defaultValue="cash">
          <option value="cash">Cash</option>
          <option value="bank_transfer">Bank transfer</option>
          <option value="mobile_wallet">Mobile wallet</option>
          <option value="cheque">Cheque</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Reference <span className="hint">(optional)</span>
        <input name="reference" maxLength={80} />
      </label>
      {plan && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Voucher</th>
                <th>For</th>
                <th>Pays</th>
                <th>Still due after</th>
              </tr>
            </thead>
            <tbody>
              {plan.map((p) => (
                <tr key={p.voucherId}>
                  <td>{p.voucherNo}</td>
                  <td>
                    {p.title}
                    {p.dueOn ? <small className="block muted">due {fmtDate(p.dueOn)}</small> : null}
                  </td>
                  <td>{pkr(p.amountMinor)}</td>
                  <td>{pkr(p.balanceAfterMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button
          type="submit"
          className="btn secondary"
          disabled={busy}
          {...hintProps('fees.collect.preview')}
        >
          Show how it is applied
        </button>
        {plan && (
          <>
            <button
              type="button"
              className="btn"
              disabled={busy}
              {...hintProps('fees.collect.confirm')}
              onClick={async () => {
                const form = document.getElementById('collect') as HTMLFormElement;
                setBusy(true);
                setError(null);
                const res = await send('POST', `/fees/students/${studentId}/collect`, {
                  ...body(new FormData(form)),
                  idempotencyKey: key,
                });
                setBusy(false);
                if (res.ok) setReceipt({ receiptNo: Number(res.data.receiptNo) });
                else
                  setError(
                    messageFor(res.data.code, {
                      FEE_OVERPAYMENT: `That is more than the ${pkr(dueMinor)} due.`,
                    }),
                  );
              }}
            >
              Record payment
            </button>
            <InfoHint id="fees.collect.confirm" />
          </>
        )}
      </div>
    </form>
  );
}
