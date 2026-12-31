import Link from 'next/link';
import { courseClass, groupBy } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';

export const metadata = { title: 'Assessments' };

interface Assessment {
  id: string;
  title: string;
  kind: string;
  totalMarks: number;
  published: boolean;
  course: string;
  className: string | null;
  sectionName: string | null;
  enrolled: number;
  graded: number;
}
interface Result {
  studentName: string;
  id: string;
  title: string;
  kind: string;
  course: string;
  totalMarks: number;
  marks: number;
  percent: number;
  remarks: string | null;
}
const KIND: Record<string, string> = {
  assignment: 'Assignment',
  quiz: 'Quiz',
  test: 'Test',
  exam: 'Exam',
};

export default async function AssessmentsPage() {
  const session = await requireSession();
  if (!can(session, 'assessments:read')) {
    if (!isFamily(session))
      return <p className="empty-state">You do not have access to assessments.</p>;
    const rows = (await apiGet<Result[]>('/me/results')) ?? [];
    return (
      <div className="stack">
        <div className="page-head">
          <h1>Results</h1>
          <p>Marks your teachers have published.</p>
        </div>
        {rows.length === 0 && (
          <p className="empty-state card">No results have been published yet.</p>
        )}
        {groupBy(rows, (r) => r.studentName).map(([student, list]) => (
          <section key={student} className="card">
            <header>
              <h2>{student}</h2>
            </header>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Assessment</th>
                    <th>Course</th>
                    <th>Marks</th>
                    <th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={`${r.id}${student}`}>
                      <td>
                        <strong>{r.title}</strong>
                        <small className="block muted">{KIND[r.kind]}</small>
                      </td>
                      <td>{r.course}</td>
                      <td>
                        <strong>
                          {r.marks} / {r.totalMarks}
                        </strong>{' '}
                        <span className="status">{r.percent}%</span>
                      </td>
                      <td className="muted">{r.remarks ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
      </div>
    );
  }

  const list = (await apiGet<Assessment[]>('/assessments')) ?? [];
  const canManage = can(session, 'assessments:manage');
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Assessments</h1>
          <p>Assignments, quizzes, tests and exams. Marks stay private until you publish them.</p>
        </div>
        {canManage && (
          <Link className="btn" href="/assessments/new">
            <Icon name="plus" size={18} />
            New assessment
          </Link>
        )}
      </div>
      {list.length === 0 ? (
        <p className="empty-state card">No assessments yet.</p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Course</th>
                  <th>Marks entered</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <Link href={`/assessments/${a.id}`}>
                        <strong>{a.title}</strong>
                      </Link>
                      <small className="block muted">
                        {KIND[a.kind]} · out of {a.totalMarks}
                      </small>
                    </td>
                    <td>
                      {a.course}
                      <small className="block muted">{courseClass(a) || 'No class'}</small>
                    </td>
                    <td>
                      {a.graded} of {a.enrolled}
                    </td>
                    <td>
                      <span className={a.published ? 'status ok' : 'status warn'}>
                        {a.published ? 'Published' : 'Draft'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
