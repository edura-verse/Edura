import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, brandOf, requirePermission } from '../../../../../../../lib/session';
import { PrintButton } from '../../../../../people-ui';
import { type Card, ReportCard } from '../../../../report-card';

export const metadata = { title: 'Report card' };

export default async function Page({
  params,
}: {
  params: Promise<{ id: string; studentId: string }>;
}) {
  const { id, studentId } = await params;
  const session = await requirePermission('results:read');
  const c = await apiGet<Card>(`/results/exams/${id}/report-card/${studentId}`);
  if (!c) notFound();
  return (
    <div className="stack">
      <ReportCard c={c} brand={brandOf(session)} />
      <div className="row no-print">
        <Link className="btn secondary" href={`/results/exams/${id}`}>
          Back
        </Link>
        <PrintButton />
      </div>
    </div>
  );
}
