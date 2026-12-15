import Link from 'next/link';
import { pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { permLabel } from '../../approvals/labels';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Approval Rules' };

interface Step {
  permission: string;
  minAmountMinor?: number | null;
}
interface Rule {
  kind: string;
  title: string;
  policy: {
    steps: Step[];
    escalateAfterDays: number | null;
    allowSameApprover: boolean;
    active: boolean;
    custom: boolean;
  };
}

export default async function ApprovalRules() {
  await requirePermission('approvals:manage');
  const rules = (await apiGet<Rule[]>('/approvals/rules')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Approval Rules"
        sub="Who has to approve each kind of request, in what order, and when a waiting request is flagged. A change applies to new requests; requests already waiting keep the steps they started with."
      />
      <Table
        rows={rules}
        id={(r) => r.kind}
        empty="Nothing needs approval yet."
        cols={[
          {
            h: 'Request',
            r: (r) => <Link href={`/admin/approval-rules/${r.kind}`}>{r.title}</Link>,
          },
          {
            h: 'Approved by',
            r: (r) =>
              r.policy.active ? (
                <ol className="approval-steps-inline">
                  {r.policy.steps.map((s) => (
                    <li key={`${s.permission}${s.minAmountMinor ?? ''}`}>
                      {permLabel(s.permission)}
                      {s.minAmountMinor ? ` (from ${pkr(s.minAmountMinor)})` : ''}
                    </li>
                  ))}
                </ol>
              ) : (
                'Not needed: applied at once'
              ),
          },
          {
            h: 'Flagged after',
            r: (r) =>
              r.policy.escalateAfterDays ? `${r.policy.escalateAfterDays} day(s)` : 'Never',
          },
          {
            h: 'Rule',
            r: (r) => <Pill>{r.policy.custom ? 'Changed by you' : 'Standard'}</Pill>,
          },
        ]}
      />
    </div>
  );
}
