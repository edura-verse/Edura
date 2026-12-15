import Link from 'next/link';
import { todayPk } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { Card, PageHead } from '../../ui';
import { monthLabel, newKey, payrollPage } from '../shared';

export const metadata = { title: 'Run Payroll' };

interface Dash {
  staffWithProfile: number;
  staffWithoutProfile: number;
  taxTableInForce: string | null;
  loansOutstandingMinor: number;
}

/** The first step of a run: pick the month (and campus). The next step opens on its own page. */
export default async function RunPayroll() {
  const { blocked } = await payrollPage('payroll:manage', 'Run Payroll');
  if (blocked) return blocked;
  const d = await apiGet<Dash>('/payroll/dashboard');
  const month = todayPk().slice(0, 7);
  return (
    <div className="stack narrow">
      <PageHead
        title="Run Payroll"
        sub="Pick the month. Edura works out everyone's pay from their salary profile, attendance, approved unpaid leave and loans, then shows you every line to check before you send it for approval."
      />
      <Card title="Before you start">
        <ul className="plain-list">
          <li>
            Staff with a salary profile: <strong>{d?.staffWithProfile ?? 0}</strong>
            {d && d.staffWithoutProfile > 0 && (
              <>
                {' '}
                ({d.staffWithoutProfile} have none yet:{' '}
                <Link href="/payroll/profiles">set them up</Link>)
              </>
            )}
          </li>
          <li>
            Staff attendance for the month should be marked: absent days and late marks come from
            it.
          </li>
          <li>
            Tax table:{' '}
            {d?.taxTableInForce ? (
              <strong>{d.taxTableInForce}</strong>
            ) : (
              <>
                none in force, so no income tax will be deducted (
                <Link href="/payroll/settings">enter the current slabs</Link>)
              </>
            )}
          </li>
        </ul>
      </Card>
      <Card title={`Start the run for ${monthLabel(month)}`}>
        <DataForm
          endpoint="/payroll/runs"
          campus="one"
          submit="Calculate payroll"
          goto="/payroll/runs/{id}"
          extra={{ idempotencyKey: newKey() }}
          done="Payroll calculated."
          fields={[
            {
              name: 'period',
              label: 'Month',
              type: 'text',
              required: true,
              defaultValue: month,
              hint: 'Format YYYY-MM. A campus has one run per month; corrections are made with an adjustment run.',
            },
            {
              name: 'note',
              label: 'Note (optional)',
              type: 'text',
              maxLength: 300,
            },
          ]}
        />
      </Card>
    </div>
  );
}
