import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet } from '../../../../../../../lib/session';
import { PageHead } from '../../../../../ui';
import { payrollPage, StatusPill } from '../../../../shared';
import { SlipBody, type SlipView } from '../../../../slip';

export const metadata = { title: 'Payslip' };

interface Slip extends SlipView {
  employeeId: string | null;
  designation: string | null;
}

export default async function PayslipViewer({
  params,
}: {
  params: Promise<{ id: string; slipId: string }>;
}) {
  const { id, slipId } = await params;
  const { blocked } = await payrollPage('payroll:read', 'Payslip');
  if (blocked) return blocked;
  const s = await apiGet<Slip>(`/payroll/runs/${id}/slips/${slipId}`);
  if (!s) notFound();
  return (
    <div className="stack">
      <PageHead
        title={`${s.kind === 'adjustment' ? 'Payslip correction' : 'Payslip'}: ${s.name}`}
        sub={[s.periodLabel, s.campusName, s.employeeId, s.designation].filter(Boolean).join(' · ')}
        actions={
          <>
            <StatusPill status={s.runStatus} />
            <a
              className="btn small secondary"
              href={`/api/payroll/runs/${id}/slips/${slipId}/pdf`}
              download
            >
              Download PDF
            </a>
            <Link className="btn small secondary" href={`/payroll/runs/${id}`}>
              Back to the run
            </Link>
          </>
        }
      />
      <SlipBody s={s} showWarnings />
    </div>
  );
}
