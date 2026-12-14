import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr, todayPk } from '../../../../../lib/format';
import { hint } from '../../../../../lib/hints';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import type { Voucher } from '../../shared';

export const metadata = { title: 'Request a refund' };

/** A refund is only a request until it is approved; then the money handed back is recorded. */
export default async function Refund({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('finance:manage');
  const { id } = await params;
  const v = await apiGet<Voucher>(`/fees/vouchers/${id}`);
  if (!v) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href={`/fees/${id}`}>← Back to the voucher</Link>
        </p>
        <h1>Request a refund</h1>
        <p>
          Voucher {v.voucherNo} · {v.studentName} · {v.title}. Received so far {pkr(v.paidMinor)},
          due {fmtDate(v.dueOn)}. A refund cannot be more than what has been received and not
          already refunded. It does not change anything until it is approved; follow it under
          Refunds.
        </p>
      </div>
      <DataForm
        endpoint={`/fees/vouchers/${id}/refunds`}
        submit="Send for approval"
        hint={hint('fees.refund.send')}
        done="Sent. It waits for approval under Refunds."
        goto="/finance/refunds"
        extra={{ idempotencyKey: randomUUID() }}
        fields={[
          {
            name: 'amountMinor',
            label: 'Amount to hand back (PKR)',
            type: 'number',
            money: true,
            required: true,
            min: 1,
            max: v.paidMinor / 100,
          },
          {
            name: 'refundedOn',
            label: 'Handed back on',
            type: 'date',
            required: true,
            defaultValue: todayPk(),
          },
          {
            name: 'method',
            label: 'How it is handed back',
            type: 'select',
            required: true,
            options: [
              ['cash', 'Cash'],
              ['bank_transfer', 'Bank transfer'],
              ['mobile_wallet', 'Mobile wallet'],
              ['cheque', 'Cheque'],
              ['other', 'Other'],
            ].map(([value, label]) => ({ value: value as string, label: label as string })),
          },
          { name: 'reference', label: 'Reference (optional)', maxLength: 80 },
          { name: 'reason', label: 'Reason', type: 'textarea', required: true, maxLength: 300 },
        ]}
      />
    </div>
  );
}
