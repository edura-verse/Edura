import Link from 'next/link';
import { redirect } from 'next/navigation';
import { fmtDate, pkr, todayPk } from '../../../../../lib/format';
import { hintProps } from '../../../../../lib/hints';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PaymentForm } from '../../../fees/[id]/payment-form';
import {
  classLabel,
  FEE_STATUS,
  type FeeStudent,
  type Voucher,
  voucherLines,
} from '../../../fees/shared';

export const metadata = { title: 'Collect fee' };

type Detail = Voucher & {
  studentUserId: string;
  student: FeeStudent | null;
  payments: {
    id: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    receiptNo: number | null;
  }[];
};

/** Collect fee, step 2: the voucher whose number was typed at the counter, and its payment form. */
export default async function CollectVoucherPage({
  searchParams,
}: {
  searchParams: Promise<{ no?: string }>;
}) {
  await requirePermission('fees:manage');
  const raw = ((await searchParams).no ?? '').trim();
  const v = /^\d{1,10}$/.test(raw) ? await apiGet<Detail>(`/fees/vouchers/by-number/${raw}`) : null;
  // Not found: back to the counter, which says so and keeps the number for correcting.
  if (!v) redirect(raw ? `/finance/collect?no=${encodeURIComponent(raw)}` : '/finance/collect');
  const [label, tone] = FEE_STATUS[v.status] ?? [v.status, ''];
  return (
    <div className="stack narrow-page">
      <Link className="back-link" href="/finance/collect">
        ← Collect another fee
      </Link>
      <section className="card card-body stack-sm">
        <div className="page-head-row">
          <div>
            <h2>
              Voucher {v.voucherNo} · {v.title}
            </h2>
            <p className="muted">
              {v.studentName}
              {v.student && classLabel(v.student) ? ` · ${classLabel(v.student)}` : ''}
              {v.student?.rollNo ? ` · Roll ${v.student.rollNo}` : ''} · due {fmtDate(v.dueOn)} ·{' '}
              <span className={`status ${tone}`}>{label}</span>
            </p>
          </div>
          <span className="row">
            <Link
              className="btn secondary small"
              href={`/finance/collect/${v.studentUserId}`}
              {...hintProps('fees.collect.student')}
            >
              Collect across vouchers
            </Link>
            <Link
              className="btn secondary small"
              href={`/fees/${v.id}`}
              {...hintProps('fees.collect.open')}
            >
              Open voucher
            </Link>
          </span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {voucherLines(v).map(([line, amount]) => (
                <tr key={line}>
                  <td>{line}</td>
                  <td>{pkr(amount)}</td>
                </tr>
              ))}
              <tr>
                <td>Received so far</td>
                <td>{pkr(v.paidMinor)}</td>
              </tr>
              <tr>
                <th>Still due</th>
                <th>{pkr(v.balanceMinor)}</th>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {v.balanceMinor > 0 ? (
        <PaymentForm id={v.id} balanceMinor={v.balanceMinor} today={todayPk()} />
      ) : (
        <p className="notice">This voucher is paid in full.</p>
      )}

      {v.payments.length > 0 && (
        <section className="card">
          <header>
            <h2>Payments on this voucher</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {v.payments.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtDate(p.receivedOn)}</td>
                    <td>{pkr(p.amountMinor)}</td>
                    <td>
                      <Link
                        href={
                          p.receiptNo ? `/fees/receipts/${p.receiptNo}` : `/fees/receipt/${p.id}`
                        }
                      >
                        Print receipt
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
