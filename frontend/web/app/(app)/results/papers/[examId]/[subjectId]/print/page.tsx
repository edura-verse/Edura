import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../../../lib/session';
import { PrintButton } from '../../../../../people-ui';
import { DownloadPdf } from '../../../download-pdf';
import { PaperView, type PrintData } from '../../../paper-view';

export const metadata = { title: 'Print exam paper' };

export default async function PrintPaper({
  params,
  searchParams,
}: {
  params: Promise<{ examId: string; subjectId: string }>;
  searchParams: Promise<{ key?: string; pdf?: string }>;
}) {
  const s = await requirePermission('results:read');
  const { examId, subjectId } = await params;
  const q = await searchParams;
  const key = q.key === '1';
  const p = await apiGet<PrintData>(
    `/results/exams/${examId}/papers/${subjectId}/print${key ? '?key=1' : ''}`,
  );
  if (!p) notFound();
  // The Owner and administrators can save a submitted or approved paper as a PDF.
  const pdf = can(s, 'papers:review') && (p.status === 'submitted' || p.status === 'approved');
  const fileName = `${p.subject} paper - ${p.exam} - ${p.className}${key ? ' - answer key' : ''}`;
  return (
    <div className="stack">
      <div className="row no-print">
        <Link className="btn secondary" href={`/results/papers/${examId}/${subjectId}`}>
          Back
        </Link>
        <PrintButton />
        {pdf && <DownloadPdf fileName={fileName} auto={q.pdf === '1'} />}
      </div>
      <PaperView p={p} showKey={key} />
    </div>
  );
}
