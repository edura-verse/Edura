import Link from 'next/link';
import { apiClasses, apiGet, can, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { STATUS } from '../status';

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

export default async function ExamsPage() {
  const s = await requirePermission('results:read');
  const manage = can(s, 'results:manage');
  const [exams, classes] = await Promise.all([
    apiGet<Ex[]>('/results/exams'),
    manage ? apiClasses() : Promise.resolve(null),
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
          <form
            method="get"
            action="/results/exams/new"
            className="inline-form form card card-body"
          >
            <label>
              Class
              <select name="classId" defaultValue="" required>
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
        </>
      )}
    </div>
  );
}
