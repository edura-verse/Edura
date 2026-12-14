import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../../lib/session';
import { ActionButton } from '../../../kit';
import { Card, PageHead, Pill, Table } from '../../../ui';
import { PAPER_STATUS } from '../../papers/paper-view';
import { STATUS } from '../../status';
import { SetterPicker } from './setter-picker';

export const metadata = { title: 'Exam' };

interface B {
  exam: {
    id: string;
    name: string;
    type: string;
    status: string;
    className: string;
    sessionName: string;
  };
  subjects: { id: string; name: string; maxMarks: number; passMarks: number }[];
  rows: { userId: string; name: string }[];
}

export default async function ExamPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePermission('results:read');
  const b = await apiGet<B>(`/results/exams/${id}/broadsheet`);
  if (!b) notFound();
  const st = b.exam.status;
  const reviewer = can(s, 'papers:review');
  const [papers, staff] = await Promise.all([
    apiGet<{ examId: string; subjectId: string; setterUserId: string | null; status: string }[]>(
      '/results/papers',
    ),
    reviewer
      ? apiGet<{ userId: string; name: string; role: string; status: string }[]>('/people/staff')
      : Promise.resolve(null),
  ]);
  const paperOf = new Map(
    (papers ?? []).filter((p) => p.examId === id).map((p) => [p.subjectId, p]),
  );
  const teachers = (staff ?? []).filter((t) => t.role === 'teacher' && t.status === 'active');
  return (
    <div className="stack">
      <PageHead
        title={b.exam.name}
        sub={`${b.exam.className} · ${b.exam.sessionName} · ${b.exam.type}`}
        actions={
          <Link className="btn secondary" href="/results/exams">
            Back
          </Link>
        }
      />
      <Card title="Review and publishing">
        <p>
          Status: <Pill tone={STATUS[st]?.[1]}>{STATUS[st]?.[0]}</Pill> Marks can be changed only
          while the exam is a draft. Students and guardians see results only after they are
          published.
        </p>
        <div className="row">
          {st === 'draft' && can(s, 'results:enter') && (
            <ActionButton
              label="Submit for review"
              endpoint={`/results/exams/${id}/submit`}
              confirm="Submit for review? Marks are locked until it is returned."
            />
          )}
          {(st === 'under_review' || st === 'approved') && can(s, 'results:approve') && (
            <ActionButton label="Return to draft" endpoint={`/results/exams/${id}/return`} />
          )}
          {st === 'under_review' && can(s, 'results:approve') && (
            <ActionButton label="Approve" endpoint={`/results/exams/${id}/approve`} />
          )}
          {st === 'approved' && can(s, 'results:publish') && (
            <ActionButton
              label="Publish results"
              endpoint={`/results/exams/${id}/publish`}
              confirm="Publish? Students and guardians will be able to see these results."
            />
          )}
        </div>
      </Card>
      <h2>Subjects</h2>
      <Table
        rows={b.subjects}
        id={(x) => x.id}
        empty=""
        cols={[
          { h: 'Subject', r: (x) => x.name },
          { h: 'Max', r: (x) => x.maxMarks },
          { h: 'Pass', r: (x) => x.passMarks },
          {
            h: 'Exam paper',
            r: (x) => {
              const p = paperOf.get(x.id);
              return (
                <span className="row">
                  {reviewer && (
                    <SetterPicker
                      endpoint={`/results/exams/${id}/papers/${x.id}`}
                      teachers={teachers}
                      current={p?.setterUserId ?? null}
                      locked={p?.status === 'submitted' || p?.status === 'approved'}
                    />
                  )}
                  {p && (
                    <Pill tone={PAPER_STATUS[p.status]?.[1]}>{PAPER_STATUS[p.status]?.[0]}</Pill>
                  )}
                  {p && (
                    <Link className="btn small secondary" href={`/results/papers/${id}/${x.id}`}>
                      {reviewer ? 'Open paper' : 'Write paper'}
                    </Link>
                  )}
                </span>
              );
            },
          },
          {
            h: '',
            right: true,
            r: (x) => (
              <Link
                className="btn small secondary"
                href={`/results/exams/${id}/marks?subjectId=${x.id}`}
              >
                {st === 'draft' && can(s, 'results:enter') ? 'Enter marks' : 'View marks'}
              </Link>
            ),
          },
        ]}
      />
      <div className="row">
        <Link className="btn" href={`/results/exams/${id}/broadsheet`}>
          Broadsheet
        </Link>
      </div>
      <h2>Report cards</h2>
      <Table
        rows={b.rows}
        id={(r) => r.userId}
        empty="No students in this class."
        cols={[
          { h: 'Student', r: (r) => r.name },
          {
            h: '',
            right: true,
            r: (r) => (
              <Link
                className="btn small secondary"
                href={`/results/exams/${id}/report-card/${r.userId}`}
              >
                Report card
              </Link>
            ),
          },
        ]}
      />
    </div>
  );
}
