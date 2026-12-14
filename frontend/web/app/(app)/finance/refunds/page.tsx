import { fmtDate, fmtDateTime, pkr } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Refunds & Approvals' };

interface Req {
  id: string;
  kind: 'refund' | 'adjustment';
  voucherNo: number;
  studentName: string;
  amountMinor: number;
  method: string | null;
  adjustmentKind: string | null;
  onDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  requestedBy: string;
  decidedBy: string | null;
  decisionNote: string | null;
  createdAt: string;
}
const STATUS: Record<string, [string, 'ok' | 'warn' | undefined]> = {
  pending: ['Waiting for approval', 'warn'],
  approved: ['Approved', 'ok'],
  rejected: ['Rejected', undefined],
  cancelled: ['Withdrawn', undefined],
};

/** Refunds, and large fee reductions, that wait for someone else to approve them. */
export default async function Refunds() {
  const s = await requirePermission('finance:read');
  const rows = (await apiGet<Req[]>('/fees/requests')) ?? [];
  const manage = can(s, 'finance:manage');
  return (
    <div className="stack">
      <PageHead
        title="Refunds & Approvals"
        sub="Money handed back to a family, and fee reductions above the approval limit. Nothing changes on the voucher until a request is approved. Open a voucher to ask for a refund."
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No requests yet."
        cols={[
          { h: 'Asked', r: (r) => fmtDateTime(r.createdAt) },
          {
            h: 'What',
            r: (r) =>
              r.kind === 'refund'
                ? 'Refund'
                : `Reduction (${(r.adjustmentKind ?? '').replace('_', ' ')})`,
          },
          { h: 'Voucher', r: (r) => `${r.voucherNo} · ${r.studentName}` },
          { h: 'Amount', r: (r) => pkr(r.amountMinor) },
          { h: 'On', r: (r) => fmtDate(r.onDate) },
          { h: 'Reason', r: (r) => r.reason },
          { h: 'Asked by', r: (r) => r.requestedBy },
          {
            h: 'Status',
            r: (r) => (
              <>
                <Pill tone={STATUS[r.status]?.[1]}>{STATUS[r.status]?.[0] ?? r.status}</Pill>
                {r.decidedBy && (
                  <small className="block muted">
                    {r.decidedBy}
                    {r.decisionNote ? `: ${r.decisionNote}` : ''}
                  </small>
                )}
              </>
            ),
          },
          ...(manage
            ? [
                {
                  h: '',
                  right: true,
                  r: (r: Req) =>
                    r.status === 'pending' ? (
                      <ActionButton
                        label="Withdraw"
                        endpoint={`/fees/requests/${r.id}/cancel`}
                        confirm="Withdraw this request?"
                      />
                    ) : null,
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
