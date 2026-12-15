import { pkr } from '../../../../lib/format';
import { apiGet, can } from '../../../../lib/session';
import { ActionLink, campusCol, PageHead, Table } from '../../ui';
import { monthLabel, payrollPage, StatusPill } from '../shared';

export const metadata = { title: 'Payroll History' };

interface Run {
  id: string;
  campusId: string;
  kind: string;
  period: string;
  status: string;
  staffCount: number;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  rejectedReason: string | null;
}

export default async function PayrollHistory() {
  const { session, blocked } = await payrollPage('payroll:read', 'Payroll History');
  if (blocked) return blocked;
  const rows = (await apiGet<Run[]>('/payroll/runs')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Payroll History"
        sub="Every payroll run, newest first. A run is locked once it is approved; mistakes are corrected by a separate adjustment run."
        actions={
          can(session, 'payroll:manage') && <ActionLink href="/payroll/run">Run payroll</ActionLink>
        }
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No payroll has been run yet."
        cols={[
          ...campusCol<Run>(session.campuses),
          { h: 'Month', r: (r) => monthLabel(r.period) },
          { h: 'Type', r: (r) => (r.kind === 'adjustment' ? 'Correction' : 'Monthly run') },
          { h: 'Staff', r: (r) => r.staffCount },
          { h: 'Gross', r: (r) => pkr(r.grossMinor) },
          { h: 'Deductions', r: (r) => pkr(r.deductionsMinor) },
          { h: 'Net pay', r: (r) => pkr(r.netMinor) },
          {
            h: 'Status',
            r: (r) => (
              <>
                <StatusPill status={r.status} />
                {r.rejectedReason && r.status === 'draft' && (
                  <span className="hint"> Sent back: {r.rejectedReason}</span>
                )}
              </>
            ),
          },
          {
            h: '',
            right: true,
            r: (r) => <ActionLink href={`/payroll/runs/${r.id}`}>Open</ActionLink>,
          },
        ]}
      />
    </div>
  );
}
