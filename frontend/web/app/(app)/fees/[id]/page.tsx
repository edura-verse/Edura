import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { FEE_STATUS, type Voucher } from '../shared';
import { PaymentForm } from './payment-form';

export const metadata = { title: 'Voucher' };

type Detail = Voucher & {
  payments: {
    id: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    reference: string | null;
    recordedBy: string;
  }[];
};
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  other: 'Other',
};

export default async function VoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('fees:read');
  const v = await apiGet<Detail>(`/fees/vouchers/${(await params).id}`);
  if (!v) notFound();
  const [label, tone] = FEE_STATUS[v.status] ?? [v.status, ''];
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/fees">← All vouchers</Link>
        </p>
        <h1>{v.title}</h1>
        <p>
          {v.studentName} · due {fmtDate(v.dueOn)} ·{' '}
          <span className={`status ${tone}`}>{label}</span>
        </p>
      </div>
      <dl className="stats">
        <div className="stat">
          <dt>Amount</dt>
          <dd>{pkr(v.amountMinor)}</dd>
        </div>
        <div className="stat">
          <dt>Received</dt>
          <dd>{pkr(v.paidMinor)}</dd>
        </div>
        <div className="stat">
          <dt>Still due</dt>
          <dd>{pkr(v.balanceMinor)}</dd>
        </div>
      </dl>

      <section className="card">
        <header>
          <h2>Payments received</h2>
        </header>
        {v.payments.length === 0 ? (
          <p className="empty-state">No payments recorded yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Method</th>
                  <th>Reference</th>
                  <th>Recorded by</th>
                </tr>
              </thead>
              <tbody>
                {v.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.receivedOn)}</td>
                    <td>{pkr(p.amountMinor)}</td>
                    <td>{METHOD[p.method] ?? p.method}</td>
                    <td className="muted">{p.reference ?? ''}</td>
                    <td className="muted">{p.recordedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {can(session, 'fees:manage') && v.balanceMinor > 0 && (
        <PaymentForm id={v.id} balanceMinor={v.balanceMinor} today={todayPk()} />
      )}
    </div>
  );
}
