import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { STATUS } from '../status';
import { ExamForm } from './exam-form';

export const metadata = { title: 'Results' };

interface Ex {
  id: string;
  name: string;
  type: string;
  status: string;
  className: string;
  sessionName: string;
  papers: number;
}

export default async function ExamsPage({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string }>;
}) {
  const s = await requirePermission('results:read');
  const { classId } = await searchParams;
  const manage = can(s, 'results:manage');
  const [exams, classes, sessions, detail] = await Promise.all([
    apiGet<Ex[]>('/results/exams'),
    manage ? apiGet<{ id: string; name: string }[]>('/academics/classes') : Promise.resolve(null),
    manage
      ? apiGet<{ id: string; name: string; terms: { id: string; name: string }[] }[]>(
          '/academics/sessions',
        )
      : Promise.resolve(null),
    manage && classId
      ? apiGet<{ sessionId: string | null; subjects: { subjectId: string; name: string }[] }>(
          `/academics/classes/${classId}`,
        )
      : Promise.resolve(null),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Results"
        sub="Examinations, marks, grades and the review-and-publish workflow."
      />
      <Table
        rows={exams ?? []}
        id={(e) => e.id}
        empty="No exams yet."
        cols={[
          { h: 'Exam', r: (e) => <Link href={`/results/exams/${e.id}`}>{e.name}</Link> },
          { h: 'Class', r: (e) => e.className },
          { h: 'Session', r: (e) => e.sessionName },
          { h: 'Type', r: (e) => e.type },
          { h: 'Subjects', r: (e) => e.papers },
          {
            h: 'Status',
            r: (e) => <Pill tone={STATUS[e.status]?.[1]}>{STATUS[e.status]?.[0] ?? e.status}</Pill>,
          },
        ]}
      />
      {manage && (
        <>
          <h2>Schedule an exam</h2>
          <form method="get" className="inline-form form card card-body">
            <label>
              Class
              <select name="classId" defaultValue={classId ?? ''} required>
                <option value="">Choose…</option>
                {(classes ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" type="submit">
              Continue
            </button>
          </form>
          {classId && detail && (sessions ?? []).length > 0 && (
            <ExamForm
              classId={classId}
              sessions={sessions ?? []}
              subjects={detail.subjects}
              defaultSessionId={detail.sessionId}
            />
          )}
          {classId && (sessions ?? []).length === 0 && (
            <p className="notice">Create an academic session first.</p>
          )}
        </>
      )}
    </div>
  );
}
