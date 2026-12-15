import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../../lib/session';
import { ActionButton, DataForm } from '../../../../kit';
import { Card, PageHead, Pill } from '../../../../ui';
import { PAPER_STATUS, PaperView, type PrintData } from '../../paper-view';
import { PaperBuilder, type PaperContent } from './paper-builder';

export const metadata = { title: 'Exam paper' };

interface Detail {
  exam: string;
  className: string;
  subject: string;
  maxMarks: number;
  examDate: string | null;
  setter: string | null;
  status: string;
  reviewNote: string | null;
  reviewedBy: string | null;
  updatedAt: string | null;
  paper: PaperContent | null;
  totalMarks: number;
  canEdit: boolean;
  canReview: boolean;
}

export default async function PaperPage({
  params,
}: {
  params: Promise<{ examId: string; subjectId: string }>;
}) {
  await requirePermission('results:read');
  const { examId, subjectId } = await params;
  const endpoint = `/results/exams/${examId}/papers/${subjectId}`;
  const p = await apiGet<Detail>(endpoint);
  if (!p) notFound();
  const view = p.canEdit ? null : await apiGet<PrintData>(`${endpoint}/print`);
  const here = `/results/papers/${examId}/${subjectId}`;
  return (
    <div className="stack">
      <PageHead
        title={`${p.subject} paper`}
        sub={`${p.exam} · ${p.className} · ${p.maxMarks} marks${p.examDate ? ` · ${fmtDate(p.examDate)}` : ''}`}
        actions={
          <>
            <Link className="btn secondary" href="/results/papers">
              Back
            </Link>
            {p.canEdit && (
              <Link className="btn" href={`${here}/add`}>
                Add questions
              </Link>
            )}
            {p.canReview && (p.status === 'submitted' || p.status === 'approved') && (
              <Link className="btn" href={`${here}/print?pdf=1`}>
                Download PDF
              </Link>
            )}
            <Link className="btn secondary" href={`${here}/print`}>
              Print paper
            </Link>
            <Link className="btn secondary" href={`${here}/print?key=1`}>
              Print answer key
            </Link>
          </>
        }
      />
      <Card title="Status">
        <p>
          <Pill tone={PAPER_STATUS[p.status]?.[1]}>{PAPER_STATUS[p.status]?.[0] ?? p.status}</Pill>{' '}
          Written by {p.setter}. Total {p.totalMarks} of {p.maxMarks} marks.
        </p>
        {p.status === 'returned' && p.reviewNote && (
          <p className="alert">
            Returned by {p.reviewedBy}: {p.reviewNote}
          </p>
        )}
        {p.status === 'submitted' && !p.canReview && (
          <p className="muted">
            Submitted and locked. An administrator will approve it or return it to you for changes.
          </p>
        )}
        {p.canReview && p.status === 'submitted' && (
          <div className="row">
            <ActionButton
              label="Approve paper"
              endpoint={`${endpoint}/approve`}
              confirm="Approve this paper? It stays locked."
            />
          </div>
        )}
      </Card>
      {p.canReview && (p.status === 'submitted' || p.status === 'approved') && (
        <Card title="Return to the teacher for changes">
          <DataForm
            endpoint={`${endpoint}/return`}
            submit="Return paper"
            done="Returned. The teacher can change the paper again."
            fields={[
              {
                name: 'note',
                label: 'What should the teacher change?',
                type: 'textarea',
                required: true,
                maxLength: 1000,
              },
            ]}
          />
        </Card>
      )}
      {p.canEdit ? (
        <PaperBuilder endpoint={endpoint} initial={p.paper} maxMarks={p.maxMarks} />
      ) : view?.sections.length ? (
        <PaperView p={view} />
      ) : (
        <p className="empty-state card">The teacher has not written any questions yet.</p>
      )}
    </div>
  );
}
