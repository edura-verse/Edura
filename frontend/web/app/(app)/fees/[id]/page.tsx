import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate, pkr, todayPk } from '../../../../lib/format';
import { hint, hintProps } from '../../../../lib/hints';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { HistoryPanel } from '../../history-panel';
import { InfoHint } from '../../info-hint';
import { ActionButton, DataForm } from '../../kit';
import { ActionLink } from '../../ui';
import {
  classLabel,
  FEE_STATUS,
  type FeeStudent,
  lateRule,
  type Voucher,
  voucherLines,
} from '../shared';
import { PaymentForm } from './payment-form';

export const metadata = { title: 'Voucher' };

type Detail = Voucher & {
  student: FeeStudent | null;
  payments: {
    id: string;
    amountMinor: number;
    receivedOn: string;
    method: string;
    reference: string | null;
    recordedBy: string;
    receiptNo: number | null;
  }[];
  // os-s2
  isSplit?: boolean;
  installment?: { no: number; of: number } | null;
  installments?: { id: string; voucherNo: number; no: number; dueOn: string }[];
  parent?: { id: string; voucherNo: number } | null;
  refunds?: {
    id: string;
    amountMinor: number;
    refundedOn: string;
    method: string;
    reason: string;
  }[];
};
const METHOD: Record<string, string> = {
  cash: 'Cash',
  bank_transfer: 'Bank transfer',
  mobile_wallet: 'Mobile wallet',
  cheque: 'Cheque',
  online: 'Online',
  other: 'Other',
};

export default async function VoucherPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('fees:read');
  const v = await apiGet<Detail>(`/fees/vouchers/${(await params).id}`);
  if (!v) notFound();
  const [label, tone] = FEE_STATUS[v.status] ?? [v.status, ''];
  const adjustments =
    (can(session, 'finance:read') &&
      (await apiGet<
        { id: string; kind: string; amountMinor: number; reason: string; authorizedBy: string }[]
      >(`/finance/adjustments?voucherId=${v.id}`))) ||
    [];
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <p>
            <Link href="/fees">← All vouchers</Link>
          </p>
          <h1>{v.title}</h1>
          <p>
            Voucher {v.voucherNo} · {v.studentName}
            {v.student && classLabel(v.student) ? ` · ${classLabel(v.student)}` : ''}
            {v.student?.rollNo ? ` · Roll ${v.student.rollNo}` : ''} · due {fmtDate(v.dueOn)} ·{' '}
            <span className={`status ${tone}`}>{v.isSplit ? 'Moved to installments' : label}</span>
            {v.installment ? ` · installment ${v.installment.no} of ${v.installment.of}` : ''}
          </p>
          {v.parent && (
            <p className="muted">
              Part of voucher <Link href={`/fees/${v.parent.id}`}>{v.parent.voucherNo}</Link>, which
              was split.
            </p>
          )}
        </div>
        <div className="row">
          <a
            className="btn secondary small"
            href={`/api/fees/vouchers/${v.id}/pdf`}
            download
            {...hintProps('fees.download')}
          >
            Download PDF
          </a>
          {can(session, 'fees:manage') && !v.isSplit && !v.installment && v.balanceMinor > 0 && (
            <ActionLink href={`/fees/${v.id}/installments`}>Split into installments</ActionLink>
          )}
          {can(session, 'finance:manage') && v.paidMinor > 0 && (
            <ActionLink href={`/fees/${v.id}/refund`}>Request a refund</ActionLink>
          )}
          {/* Only a voucher with nothing recorded against it; the server checks again. */}
          {can(session, 'fees:manage') && !v.paidMinor && !v.adjustmentsMinor && (
            <>
              <ActionButton
                label="Delete voucher"
                hint={hint('fees.delete')}
                endpoint={`/fees/vouchers/${v.id}`}
                method="DELETE"
                tone="danger"
                confirm={`Delete this voucher for ${v.studentName}? This cannot be undone.`}
                redirectTo="/fees"
              />
              <InfoHint id="fees.delete" />
            </>
          )}
        </div>
      </div>
      <dl className="stats">
        <div className="stat">
          <dt>Amount{v.adjustmentsMinor ? ` (was ${pkr(v.grossMinor ?? 0)})` : ''}</dt>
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
          <h2>What this voucher is for</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <tbody>
              {voucherLines(v).map(([label, amount]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>{pkr(amount)}</td>
                </tr>
              ))}
              <tr>
                <th>Total</th>
                <th>{pkr(v.amountMinor)}</th>
              </tr>
            </tbody>
          </table>
        </div>
        {v.lateFee && (
          <p className="muted card-body">Late fee: {lateRule(v.lateFee)}, until paid in full.</p>
        )}
      </section>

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
                  <th aria-label="Receipt" />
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
                    <td className="actions">
                      <ActionLink
                        href={
                          p.receiptNo ? `/fees/receipts/${p.receiptNo}` : `/fees/receipt/${p.id}`
                        }
                      >
                        Receipt{p.receiptNo ? ` ${p.receiptNo}` : ''}
                      </ActionLink>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {(v.installments?.length ?? 0) > 0 && (
        <section className="card">
          <header>
            <h2>Installments</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {v.installments?.map((k) => (
                  <tr key={k.id}>
                    <td>
                      <Link href={`/fees/${k.id}`}>
                        Installment {k.no} (voucher {k.voucherNo})
                      </Link>
                    </td>
                    <td>due {fmtDate(k.dueOn)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {(v.refunds?.length ?? 0) > 0 && (
        <section className="card">
          <header>
            <h2>Refunds handed back</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {v.refunds?.map((x) => (
                  <tr key={x.id}>
                    <td>{fmtDate(x.refundedOn)}</td>
                    <td>{pkr(x.amountMinor)}</td>
                    <td>{METHOD[x.method] ?? x.method}</td>
                    <td className="muted">{x.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {adjustments.length > 0 && (
        <section className="card">
          <header>
            <h2>Adjustments</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Why</th>
                  <th>Authorised by</th>
                </tr>
              </thead>
              <tbody>
                {adjustments.map((j) => (
                  <tr key={j.id}>
                    <td>{j.kind.replace('_', ' ')}</td>
                    <td>{pkr(j.amountMinor)}</td>
                    <td>{j.reason}</td>
                    <td className="muted">{j.authorizedBy}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {can(session, 'finance:manage') && (
        <section className="stack-sm">
          <h2>Scholarship, discount, waiver or charge</h2>
          <DataForm
            endpoint={`/finance/vouchers/${v.id}/adjustments`}
            submit="Apply adjustment"
            hint={hint('fees.adjustment.apply')}
            fields={[
              {
                name: 'kind',
                label: 'Type',
                type: 'select',
                required: true,
                options: [
                  ['scholarship', 'Scholarship'],
                  ['discount', 'Discount'],
                  ['sibling_discount', 'Sibling discount'],
                  ['concession', 'Financial concession'],
                  ['waiver', 'Fee waiver'],
                  ['late_fee', 'Late fee (adds to the amount)'],
                ].map(([value, label]) => ({ value: value as string, label: label as string })),
              },
              {
                name: 'amountMinor',
                label: 'Amount (PKR)',
                type: 'number',
                money: true,
                required: true,
                min: 1,
              },
              {
                name: 'reason',
                label: 'Reason (recorded with your name)',
                type: 'textarea',
                required: true,
                maxLength: 300,
              },
            ]}
          />
        </section>
      )}

      {can(session, 'fees:manage') && v.balanceMinor > 0 && (
        <PaymentForm id={v.id} balanceMinor={v.balanceMinor} today={todayPk()} />
      )}

      {can(session, 'audit:read') && <HistoryPanel type="fee_voucher" id={v.id} />}
    </div>
  );
}
