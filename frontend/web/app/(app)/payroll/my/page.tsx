import { pkr } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { ActionLink, PageHead, Table } from '../../ui';

export const metadata = { title: 'My Payslips' };

interface Mine {
  id: string;
  periodLabel: string;
  kind: string;
  campusName: string;
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
  paidOn: string | null;
}

// os-s4: a staff member's own payslips. Not plan-gated and needs no permission: the API only ever
// returns the signed-in person's own approved payslips.
export default async function MyPayslips() {
  await requireSession();
  const rows = (await apiGet<Mine[]>('/me/payslips')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="My Payslips"
        sub="Your payslips appear here once the month's payroll is approved."
      />
      <Table
        rows={rows}
        id={(r) => r.id}
        empty="No payslips yet."
        cols={[
          {
            h: 'Month',
            r: (r) => `${r.periodLabel}${r.kind === 'adjustment' ? ' (correction)' : ''}`,
          },
          { h: 'Gross', r: (r) => pkr(r.grossMinor) },
          { h: 'Deductions', r: (r) => pkr(r.deductionsMinor) },
          { h: 'Net pay', r: (r) => <strong>{pkr(r.netMinor)}</strong> },
          { h: 'Paid', r: (r) => r.paidOn ?? 'Not yet' },
          {
            h: '',
            right: true,
            r: (r) => (
              <>
                <ActionLink href={`/payroll/my/${r.id}`}>View</ActionLink>{' '}
                <a className="btn small secondary" href={`/api/me/payslips/${r.id}/pdf`} download>
                  PDF
                </a>
              </>
            ),
          },
        ]}
      />
    </div>
  );
}
