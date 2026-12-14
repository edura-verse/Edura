import Link from 'next/link';
import { pkr } from '../../../lib/format';
import { apiGet, can } from '../../../lib/session';
import { ActionLink, Card, PageHead, Stat, Table } from '../ui';
import { monthLabel, payrollPage, StatusPill } from './shared';

export const metadata = { title: 'Payroll' };

interface Dash {
  period: string;
  runsThisMonth: {
    id: string;
    campusName: string;
    kind: string;
    status: string;
    staffCount: number;
    netMinor: number;
  }[];
  awaitingApproval: number;
  staffWithProfile: number;
  staffWithoutProfile: number;
  monthlyBasicMinor: number;
  activeLoans: number;
  loansOutstandingMinor: number;
  taxTableInForce: string | null;
  trend: { period: string; netMinor: number; grossMinor: number }[];
}

export default async function PayrollDashboard() {
  const { session, blocked } = await payrollPage('payroll:read', 'Payroll');
  if (blocked) return blocked;
  const d = await apiGet<Dash>('/payroll/dashboard');
  if (!d) return <p className="empty-state card">Payroll is unavailable right now.</p>;
  const manage = can(session, 'payroll:manage');
  const max = Math.max(1, ...d.trend.map((t) => t.netMinor));
  return (
    <div className="stack">
      <PageHead
        title="Payroll"
        sub={`${monthLabel(d.period)}: who is paid, what is waiting, and what is owed back.`}
        actions={manage && <ActionLink href="/payroll/run">Run payroll</ActionLink>}
      />
      <dl className="stats">
        <Stat label="Staff on payroll" value={d.staffWithProfile} icon="staff" hue="blue" />
        <Stat
          label="Staff with no salary profile"
          value={d.staffWithoutProfile}
          icon="staff"
          hue={d.staffWithoutProfile ? 'red' : 'green'}
        />
        <Stat label="Monthly basic pay" value={pkr(d.monthlyBasicMinor)} icon="fees" hue="green" />
        <Stat
          label="Runs waiting for approval"
          value={d.awaitingApproval}
          icon="chart"
          hue="orange"
        />
        <Stat
          label="Loans and advances to recover"
          value={`${pkr(d.loansOutstandingMinor)} (${d.activeLoans})`}
          icon="fees"
          hue="yellow"
        />
      </dl>
      {d.staffWithoutProfile > 0 && (
        <p className="alert" role="status">
          {d.staffWithoutProfile} staff have no salary profile and will not appear in a run.{' '}
          <Link href="/payroll/profiles">Set them up</Link>
        </p>
      )}
      {!d.taxTableInForce && (
        <p className="hint">
          No tax table is in force for this month, so no income tax is deducted. Edura never assumes
          a rate: your accountant enters the current slabs under{' '}
          <Link href="/payroll/settings">Payroll Settings</Link>.
        </p>
      )}
      <Card title={`Runs for ${monthLabel(d.period)}`}>
        <Table
          rows={d.runsThisMonth}
          id={(r) => r.id}
          empty="No payroll run has been started for this month."
          cols={[
            { h: 'Campus', r: (r) => r.campusName },
            { h: 'Type', r: (r) => (r.kind === 'adjustment' ? 'Correction' : 'Monthly run') },
            { h: 'Staff', r: (r) => r.staffCount },
            { h: 'Net pay', r: (r) => pkr(r.netMinor) },
            { h: 'Status', r: (r) => <StatusPill status={r.status} /> },
            {
              h: '',
              right: true,
              r: (r) => <ActionLink href={`/payroll/runs/${r.id}`}>Open</ActionLink>,
            },
          ]}
        />
      </Card>
      <Card title="Net pay, last months">
        {d.trend.length === 0 ? (
          <p className="empty">Nothing has been approved yet.</p>
        ) : (
          <div className="bars">
            {d.trend.map((t) => (
              <div key={t.period}>
                <span>{monthLabel(t.period)}</span>
                <span className="progress">
                  <span style={{ width: `${(100 * t.netMinor) / max}%` }} />
                </span>
                <strong style={{ whiteSpace: 'nowrap' }}>{pkr(t.netMinor)}</strong>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
