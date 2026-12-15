import { notFound } from 'next/navigation';
import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, can, requireSession } from '../../../../../lib/session';
import { PrintButton } from '../../../people-ui';

export const metadata = { title: 'Receipt' };

interface Receipt {
  receiptNo: number;
  receivedOn: string;
  method: string;
  reference: string | null;
  source: string;
  receivedBy: string;
  totalMinor: number;
  student: {
    name: string;
    className: string | null;
    rollNo: string | null;
    guardian: string | null;
  } | null;
  lines: { voucherNo: number; title: string; amountMinor: number; balanceMinor: number }[];
}

export default async function ReceiptPage({ params }: { params: Promise<{ no: string }> }) {
  const s = await requireSession();
  const { no } = await params;
  if (!/^\d{1,10}$/.test(no)) notFound();
  const staff = can(s, 'fees:read');
  const r = await apiGet<Receipt>(staff ? `/fees/receipts/${no}` : `/me/receipts/${no}`);
  if (!r) notFound();
  return (
    <div className="stack narrow-page">
      <section className="card card-body">
        <h2>Fee receipt no. {r.receiptNo}</h2>
        <dl className="creds">
          <div>
            <dt>Date</dt>
            <dd>{fmtDate(r.receivedOn)}</dd>
          </div>
          <div>
            <dt>Student</dt>
            <dd>
              {r.student?.name}
              {r.student?.className ? ` · ${r.student.className}` : ''}
            </dd>
          </div>
          <div>
            <dt>Method</dt>
            <dd>
              {r.method.replace('_', ' ')}
              {r.reference ? ` (${r.reference})` : ''}
              {r.source === 'online' ? ' · paid online' : ''}
            </dd>
          </div>
          <div>
            <dt>Received by</dt>
            <dd>{r.receivedBy}</dd>
          </div>
        </dl>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Voucher</th>
                <th>For</th>
                <th>Paid</th>
                <th>Still due</th>
              </tr>
            </thead>
            <tbody>
              {r.lines.map((l) => (
                <tr key={l.voucherNo}>
                  <td>{l.voucherNo}</td>
                  <td>{l.title}</td>
                  <td>{pkr(l.amountMinor)}</td>
                  <td>{pkr(l.balanceMinor)}</td>
                </tr>
              ))}
              <tr>
                <th colSpan={2}>Total received</th>
                <th colSpan={2}>{pkr(r.totalMinor)}</th>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
      <div className="row no-print">
        <PrintButton />
        <a href={`/api/${staff ? 'fees' : 'me'}/receipts/${no}/pdf`} download>
          Download PDF
        </a>
      </div>
    </div>
  );
}
