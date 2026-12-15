import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { classLabel, FEE_STATUS, type FeeStudent, type Voucher } from '../../../fees/shared';

export const metadata = { title: 'Student fee record' };

interface FeeRecord {
  student: FeeStudent;
  totals: { billedMinor: number; paidMinor: number; dueMinor: number; overdue: number };
  vouchers: Voucher[];
  payments: {
    id: string;
    voucherId: string;
    voucherNo: number;
    voucherTitle: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    reference: string | null;
    recordedBy: string;
  }[];
  adjustments: {
    id: string;
    voucherId: string;
    voucherNo: number;
    kind: string;
    amountMinor: number;
    reason: string;
    authorizedBy: string;
    onDate: string;
  }[];
}
const METHOD: { [k: string]: string } = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  other: 'Other',
};
const KIND: { [k: string]: string } = {
  scholarship: 'Scholarship',
  discount: 'Discount',
  sibling_discount: 'Sibling discount',
  concession: 'Concession',
  waiver: 'Waiver',
  late_fee: 'Late fee',
  custom: 'Other',
};

export default async function StudentFeeRecord({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('fees:read');
  const r = await apiGet<FeeRecord>(`/fees/students/${(await params).id}`);
  if (!r) notFound();
  const s = r.student;
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/finance/students">← Find another student</Link>
        </p>
        <h1>{s.name}</h1>
        <p>
          {[
            classLabel(s),
            s.rollNo && `Roll ${s.rollNo}`,
            s.admissionNo && `Adm. ${s.admissionNo}`,
            s.guardian && `Guardian ${s.guardian}`,
          ]
            .filter(Boolean)
            .join(' · ') || 'No class yet'}
        </p>
      </div>
      <dl className="stats">
        <div className="stat">
          <dt>Billed</dt>
          <dd>{pkr(r.totals.billedMinor)}</dd>
        </div>
        <div className="stat">
          <dt>Paid</dt>
          <dd>{pkr(r.totals.paidMinor)}</dd>
        </div>
        <div className="stat">
          <dt>Still due</dt>
          <dd>
            {pkr(r.totals.dueMinor)}
            {r.totals.overdue > 0 && (
              <small className="block muted">{r.totals.overdue} overdue</small>
            )}
          </dd>
        </div>
      </dl>

      <section className="card">
        <header>
          <h2>Vouchers</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>No.</th>
                <th>Voucher</th>
                <th>Due</th>
                <th>Amount</th>
                <th>Paid</th>
                <th>Still due</th>
                <th>Status</th>
                <th aria-label="PDF" />
              </tr>
            </thead>
            <tbody>
              {r.vouchers.map((v) => (
                <tr key={v.id}>
                  <td>{v.voucherNo}</td>
                  <td>
                    <Link href={`/fees/${v.id}`}>{v.title}</Link>
                  </td>
                  <td>{fmtDate(v.dueOn)}</td>
                  <td>{pkr(v.amountMinor)}</td>
                  <td>{pkr(v.paidMinor)}</td>
                  <td>{pkr(v.balanceMinor)}</td>
                  <td>
                    <span className={`status ${FEE_STATUS[v.status]?.[1]}`}>
                      {v.isSplit ? 'Moved to installments' : FEE_STATUS[v.status]?.[0]}
                    </span>
                  </td>
                  <td>
                    <a href={`/api/fees/vouchers/${v.id}/pdf`} download>
                      PDF
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.vouchers.length === 0 && <p className="empty-state">No vouchers yet.</p>}
        </div>
      </section>

      <section className="card">
        <header>
          <h2>Payments</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Voucher</th>
                <th>Amount</th>
                <th>Method</th>
                <th>Reference</th>
                <th>Received by</th>
                <th aria-label="Receipt" />
              </tr>
            </thead>
            <tbody>
              {r.payments.map((p) => (
                <tr key={p.id}>
                  <td>{fmtDate(p.receivedOn)}</td>
                  <td>
                    {p.voucherNo} · {p.voucherTitle}
                  </td>
                  <td>{pkr(p.amountMinor)}</td>
                  <td>{METHOD[p.method] ?? p.method}</td>
                  <td>{p.reference ?? '—'}</td>
                  <td>{p.recordedBy}</td>
                  <td>
                    <Link href={`/fees/receipt/${p.id}`}>Receipt</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {r.payments.length === 0 && <p className="empty-state">No payments recorded yet.</p>}
        </div>
      </section>

      {r.adjustments.length > 0 && (
        <section className="card">
          <header>
            <h2>Adjustments</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Voucher</th>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Reason</th>
                  <th>Approved by</th>
                </tr>
              </thead>
              <tbody>
                {r.adjustments.map((j) => (
                  <tr key={j.id}>
                    <td>{fmtDate(j.onDate)}</td>
                    <td>{j.voucherNo}</td>
                    <td>{KIND[j.kind] ?? j.kind}</td>
                    <td>{pkr(j.amountMinor)}</td>
                    <td>{j.reason}</td>
                    <td>{j.authorizedBy}</td>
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
