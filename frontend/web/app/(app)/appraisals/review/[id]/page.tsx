import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../lib/format';
import { apiGet, hasFeature, isFamily, requireSession } from '../../../../../lib/session';
import { scoreText, UpgradeNotice } from '../../../hr/hr-ui';
import { PageHead } from '../../../ui';
import { type AppraisalDetail, AppraisalForm } from '../../appraisal-form';

export const metadata = { title: 'Review an appraisal' };

export default async function ReviewAppraisal({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">Appraisals are for staff.</p>;
  if (!hasFeature(s, 'hr')) return <UpgradeNotice what="Appraisals" />;
  const d = await apiGet<AppraisalDetail>(`/appraisals/review/${id}`);
  if (!d) notFound();
  return (
    <div className="stack">
      <PageHead
        title={`${d.name}: ${d.cycle.name}`}
        sub={`${fmtDate(d.cycle.periodStart)} to ${fmtDate(d.cycle.periodEnd)}. Reviewer: ${d.reviewer ?? 'not assigned'}.${d.status === 'completed' ? ` Score: ${scoreText(d.scoreBps)}.` : ''}`}
        actions={
          <Link className="btn secondary" href="/appraisals">
            Back
          </Link>
        }
      />
      <AppraisalForm detail={d} mode="review" />
    </div>
  );
}
