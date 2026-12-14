import { pkr, todayPk } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { Card, PageHead, Table } from '../../ui';
import { monthLabel, payrollPage } from '../shared';

export const metadata = { title: 'Payroll Reports' };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

interface Cost {
  period: string;
  campus: string;
  department: string;
  staff: number;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  taxMinor: number;
}
interface Totals {
  kind: string;
  label: string;
  lines: number;
  totalMinor: number;
}
interface Outstanding {
  id: string;
  name: string;
  kind: string;
  label: string;
  principalMinor: number;
  outstandingMinor: number;
  remaining: number;
  nextDue: string | null;
}

export default async function PayrollReports({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const q = await searchParams;
  const { blocked } = await payrollPage('payroll:read', 'Payroll Reports');
  if (blocked) return blocked;
  const to = q.to && MONTH.test(q.to) ? q.to : todayPk().slice(0, 7);
  const from = q.from && MONTH.test(q.from) ? q.from : `${to.slice(0, 4)}-01`;
  const range = `from=${from}&to=${to}`;
  const [cost, totals, loans] = await Promise.all([
    apiGet<Cost[]>(`/payroll/reports/cost?${range}`),
    apiGet<Totals[]>(`/payroll/reports/components?${range}`),
    apiGet<Outstanding[]>('/payroll/reports/loans'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Payroll Reports"
        sub="Figures come from approved and paid runs only. Each report downloads as a spreadsheet file (CSV)."
      />
      <form method="get" className="form card card-body inline-form">
        <label>
          From month (YYYY-MM)
          <input name="from" defaultValue={from} pattern="\d{4}-(0[1-9]|1[0-2])" required />
        </label>
        <label>
          To month (YYYY-MM)
          <input name="to" defaultValue={to} pattern="\d{4}-(0[1-9]|1[0-2])" required />
        </label>
        <div className="row">
          <button type="submit" className="btn">
            Show
          </button>
        </div>
      </form>

      <Card title={`Cost by campus and department, ${monthLabel(from)} to ${monthLabel(to)}`}>
        <p>
          <a
            className="btn small secondary"
            href={`/api/payroll/reports/cost?${range}&format=csv`}
            download
          >
            Download CSV
          </a>
        </p>
        <Table
          rows={cost ?? []}
          id={(r) => `${r.period}/${r.campus}/${r.department}`}
          empty="No approved payroll in these months."
          cols={[
            { h: 'Month', r: (r) => r.period },
            { h: 'Campus', r: (r) => r.campus },
            { h: 'Department', r: (r) => r.department },
            { h: 'Staff', r: (r) => r.staff },
            { h: 'Gross', r: (r) => pkr(r.grossMinor) },
            { h: 'Deductions', r: (r) => pkr(r.deductionsMinor) },
            { h: 'Net pay', r: (r) => pkr(r.netMinor) },
            { h: 'Tax withheld', r: (r) => pkr(r.taxMinor) },
          ]}
        />
      </Card>

      <Card title="Totals by component">
        <p>
          <a
            className="btn small secondary"
            href={`/api/payroll/reports/components?${range}&format=csv`}
            download
          >
            Download CSV
          </a>
        </p>
        <Table
          rows={totals ?? []}
          id={(r) => `${r.kind}/${r.label}`}
          empty="Nothing to show."
          cols={[
            { h: 'Type', r: (r) => (r.kind === 'earning' ? 'Earning' : 'Deduction') },
            { h: 'Component', r: (r) => r.label },
            { h: 'Payslip lines', r: (r) => r.lines },
            { h: 'Total', r: (r) => pkr(r.totalMinor) },
          ]}
        />
      </Card>

      <Card title="Loans and advances still to recover">
        <p>
          <a className="btn small secondary" href="/api/payroll/reports/loans?format=csv" download>
            Download CSV
          </a>
        </p>
        <Table
          rows={loans ?? []}
          id={(r) => r.id}
          empty="No active loans."
          cols={[
            { h: 'Staff', r: (r) => r.name },
            { h: 'For', r: (r) => `${r.kind === 'advance' ? 'Advance' : 'Loan'}: ${r.label}` },
            { h: 'Amount', r: (r) => pkr(r.principalMinor) },
            { h: 'Still to recover', r: (r) => pkr(r.outstandingMinor) },
            { h: 'Installments left', r: (r) => r.remaining },
            { h: 'Next', r: (r) => (r.nextDue ? monthLabel(r.nextDue) : '-') },
          ]}
        />
      </Card>
    </div>
  );
}
