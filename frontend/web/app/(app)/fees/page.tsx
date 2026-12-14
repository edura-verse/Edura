import Link from 'next/link';
import { fmtDate, groupBy, pkr } from '../../../lib/format';
import { hintProps } from '../../../lib/hints';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { FeesTable } from './fees-table';
import { PayOnlineButton } from './pay-online-button';
import { FEE_STATUS, lateRule, type Voucher, voucherLines } from './shared';

export const metadata = { title: 'Fees' };

export default async function FeesPage() {
  const session = await requireSession();
  if (!can(session, 'fees:read')) {
    if (!isFamily(session)) return <p className="empty-state">You do not have access to fees.</p>;
    const rows = (await apiGet<Voucher[]>('/me/fees')) ?? [];
    const pay = await apiGet<{ available: boolean; sandbox: boolean }>('/me/payments/status');
    return (
      <div className="stack">
        <div className="page-head">
          <h1>Fees</h1>
          <p>
            Fee vouchers and what is still due. {pay?.available ? 'Pay online, or pay' : 'Pay'} at the office or the
            bank and quote the voucher number; the organization records the payment here.{' '}
            <Link href="/fees/receipts">Receipts and payment history</Link>
          </p>
        </div>
        {pay?.available && pay.sandbox && (
          <p role="note" className="alert">
            <strong>SANDBOX.</strong> Online payment here is a test: no real money moves.
          </p>
        )}
        {rows.length === 0 && <p className="empty-state card">No fee vouchers yet.</p>}
        {groupBy(rows, (r) => r.studentName).map(([student, list]) => (
          <section key={student} className="card">
            <header>
              <h2>{student}</h2>
            </header>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>No.</th>
                    <th>Voucher</th>
                    <th>Due</th>
                    <th>Amount</th>
                    <th>Still due</th>
                    <th>Status</th>
                    <th aria-label="PDF" />
                    {pay?.available && <th aria-label="Pay online" />}
                  </tr>
                </thead>
                <tbody>
                  {list.map((v) => (
                    <tr key={v.id}>
                      <td>{v.voucherNo}</td>
                      <td>
                        <strong>{v.title}</strong>
                        {voucherLines(v).length > 1 && (
                          <small className="block muted">
                            {voucherLines(v)
                              .map(([label, amount]) => `${label} ${pkr(amount)}`)
                              .join(' · ')}
                          </small>
                        )}
                        {v.lateFee && (
                          <small className="block muted">Late fee: {lateRule(v.lateFee)}</small>
                        )}
                      </td>
                      <td>{fmtDate(v.dueOn)}</td>
                      <td>{pkr(v.amountMinor)}</td>
                      <td>{pkr(v.balanceMinor)}</td>
                      <td>
                        <span className={`status ${FEE_STATUS[v.status]?.[1]}`}>
                          {v.isSplit ? 'Moved to installments' : FEE_STATUS[v.status]?.[0]}
                        </span>
                      </td>
                      <td>
                        <a href={`/api/me/fees/${v.id}/pdf`} download>
                          Download PDF
                        </a>
                      </td>
                      {pay?.available && (
                        <td>
                          {v.balanceMinor > 0 && !v.isSplit && (
                            <PayOnlineButton voucherId={v.id} sandbox={pay.sandbox} />
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    );
  }

  const rows = (await apiGet<Voucher[]>('/fees/vouchers')) ?? [];
  const billed = rows.reduce((n, v) => n + v.amountMinor, 0);
  const paid = rows.reduce((n, v) => n + v.paidMinor, 0);
  const overdue = rows.filter((v) => v.status === 'overdue').length;
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Fees</h1>
          <p>Vouchers for your students, and the payments you have recorded.</p>
        </div>
        {can(session, 'fees:manage') && (
          <Link className="btn" href="/fees/new" {...hintProps('fees.new')}>
            <Icon name="plus" size={18} />
            Create vouchers
          </Link>
        )}
      </div>
      <dl className="stats">
        <div className="stat">
          <span className="stat-icon blue">
            <Icon name="fees" />
          </span>
          <dt>Billed</dt>
          <dd>{pkr(billed)}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon green">
            <Icon name="check" />
          </span>
          <dt>Collected</dt>
          <dd>{pkr(paid)}</dd>
        </div>
        <div className="stat">
          <span className="stat-icon red">
            <Icon name="lock" />
          </span>
          <dt>Outstanding</dt>
          <dd>
            {pkr(billed - paid)}
            {overdue > 0 && <small className="block muted">{overdue} overdue</small>}
          </dd>
        </div>
      </dl>
      <FeesTable rows={rows} canManage={can(session, 'fees:manage')} />
    </div>
  );
}
