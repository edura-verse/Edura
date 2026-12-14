import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requireSession } from '../../../../../lib/session';
import { PageHead } from '../../../ui';
import { StatusPill } from '../../shared';
import { SlipBody, type SlipView } from '../../slip';

export const metadata = { title: 'My Payslip' };

export default async function MyPayslip({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await requireSession();
  const s = await apiGet<SlipView>(`/me/payslips/${id}`);
  if (!s) notFound();
  return (
    <div className="stack">
      <PageHead
        title={`Payslip for ${s.periodLabel}`}
        sub={s.campusName}
        actions={
          <>
            <StatusPill status={s.runStatus} />
            <a className="btn small secondary" href={`/api/me/payslips/${id}/pdf`} download>
              Download PDF
            </a>
            <Link className="btn small secondary" href="/payroll/my">
              All payslips
            </Link>
          </>
        }
      />
      <SlipBody s={s} showWarnings={false} />
    </div>
  );
}
