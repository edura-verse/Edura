import Link from 'next/link';
import { fmtDate } from '../../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { ActionButton } from '../../../../kit';
import { PageHead, Table } from '../../../../ui';

export const metadata = { title: 'Choose the payment' };

interface Cand {
  paymentId: string;
  voucherNo: number;
  studentName: string;
  receivedOn: string;
  method: string;
  receiptNo: number;
}

/** A line that fits more than one payment (or none yet): pick the one it belongs to. */
export default async function ChoosePayment({ params }: { params: Promise<{ lineId: string }> }) {
  await requirePermission('finance:manage');
  const { lineId } = await params;
  const rows = (await apiGet<Cand[]>(`/fees/reconciliation/lines/${lineId}/candidates`)) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Choose the payment"
        sub="Payments of exactly the same amount, received within two weeks of this line and not already matched to another line."
        actions={
          <Link className="btn secondary small" href="/finance/reconciliation">
            Back to statements
          </Link>
        }
      />
      <Table
        rows={rows}
        id={(r) => r.paymentId}
        empty="No recorded payment of this amount within two weeks. Record the payment first, or set the line aside."
        cols={[
          { h: 'Receipt', r: (r) => r.receiptNo },
          { h: 'Voucher', r: (r) => r.voucherNo },
          { h: 'Student', r: (r) => r.studentName },
          { h: 'Received', r: (r) => fmtDate(r.receivedOn) },
          { h: 'Method', r: (r) => r.method },
          {
            h: '',
            right: true,
            r: (r) => (
              <ActionButton
                label="This one"
                endpoint={`/fees/reconciliation/lines/${lineId}/confirm`}
                body={{ paymentId: r.paymentId }}
                confirm={`Match this line to receipt ${r.receiptNo} (voucher ${r.voucherNo})?`}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
