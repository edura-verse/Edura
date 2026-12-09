import { pkr } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { Card, PageHead, Stat, Table } from '../../ui';

export const metadata = { title: 'Financial Overview' };

interface O {
  generatedMinor: number;
  adjustmentsMinor: number;
  dueMinor: number;
  collectedMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  vouchers: number;
  monthly: { month: string; collected: number }[];
  ledger: {
    incomeMinor: number;
    expenseMinor: number;
    byCategory: { kind: string; category: string; totalMinor: number }[];
  };
  netPositionMinor: number;
}

export default async function Overview() {
  await requirePermission('finance:read');
  const o = await apiGet<O>('/finance/overview');
  if (!o) return <p className="empty-state card">Unavailable.</p>;
  const max = Math.max(1, ...o.monthly.map((m) => m.collected));
  return (
    <div className="stack">
      <PageHead
        title="Financial Overview"
        sub="Fees generated and collected, what is outstanding, and the organization's own income and expenses."
      />
      <dl className="stats">
        <Stat label="Fees generated" value={pkr(o.generatedMinor)} icon="fees" hue="blue" />
        <Stat label="Adjustments (net)" value={pkr(o.adjustmentsMinor)} icon="fees" hue="orange" />
        <Stat label="Collected" value={pkr(o.collectedMinor)} icon="fees" hue="green" />
        <Stat label="Outstanding" value={pkr(o.outstandingMinor)} icon="fees" hue="yellow" />
        <Stat label="Overdue" value={pkr(o.overdueMinor)} icon="fees" hue="red" />
        <Stat label="Net position" value={pkr(o.netPositionMinor)} icon="chart" hue="teal" />
      </dl>
      <Card title="Collections by month (last 12 months)">
        <div className="bars">
          {o.monthly.map((m) => (
            <div key={m.month}>
              <span>{m.month}</span>
              <span className="progress">
                <span style={{ width: `${(100 * m.collected) / max}%` }} />
              </span>
              <strong style={{ whiteSpace: 'nowrap' }}>{pkr(m.collected)}</strong>
            </div>
          ))}
        </div>
      </Card>
      <h2>Income and expenses</h2>
      <p>
        Income <strong>{pkr(o.ledger.incomeMinor)}</strong> · Expenses{' '}
        <strong>{pkr(o.ledger.expenseMinor)}</strong> (student fee payments are counted above, not
        here).
      </p>
      <Table
        rows={o.ledger.byCategory}
        id={(c) => c.kind + c.category}
        empty="No income or expenses recorded yet."
        cols={[
          { h: 'Type', r: (c) => c.kind },
          { h: 'Category', r: (c) => c.category },
          { h: 'Total', r: (c) => pkr(c.totalMinor) },
        ]}
      />
    </div>
  );
}
