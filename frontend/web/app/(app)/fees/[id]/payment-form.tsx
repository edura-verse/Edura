'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { pkr } from '../../../../lib/format';
import { hintProps } from '../../../../lib/hints';
import { DateInput } from '../../../date-input';
import { InfoHint } from '../../info-hint';

export function PaymentForm({
  id,
  balanceMinor,
  today,
}: {
  id: string;
  balanceMinor: number;
  today: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Made when the form opens and renewed after each saved payment: a double click records one payment.
  const [key, setKey] = useState(() => crypto.randomUUID());

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const f = new FormData(e.currentTarget);
    const ref = String(f.get('reference') ?? '').trim();
    const { ok, data } = await send('POST', `/fees/vouchers/${id}/payments`, {
      amountPkr: Number(f.get('amount')),
      receivedOn: String(f.get('date') ?? ''),
      method: String(f.get('method') ?? ''),
      ...(ref ? { reference: ref } : {}),
      idempotencyKey: key,
    });
    setBusy(false);
    if (ok) {
      setKey(crypto.randomUUID());
      router.refresh();
    }
    else
      setError(
        messageFor(data.code, {
          FEE_OVERPAYMENT: `That is more than the ${pkr(balanceMinor)} still due.`,
        }),
      );
  }

  return (
    <form onSubmit={onSubmit} className="form card card-body">
      <h2>Record a payment</h2>
      <p className="muted">
        Record money you have received from the family. Records cannot be edited later, so check the
        amount.
      </p>
      <label>
        Amount received (PKR)
        <input
          name="amount"
          type="number"
          min={1}
          max={balanceMinor / 100}
          step={1}
          defaultValue={balanceMinor / 100}
          required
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
        Reference <span className="hint">(optional: receipt or transaction number)</span>
        <input name="reference" maxLength={80} />
      </label>
      {error && (
        <p role="alert" className="alert">
          {error}
        </p>
      )}
      <div className="row">
        <button type="submit" className="btn" disabled={busy} {...hintProps('fees.payment.record')}>
          {busy ? 'Saving…' : 'Record payment'}
        </button>
        <InfoHint id="fees.payment.record" />
      </div>
    </form>
  );
}
