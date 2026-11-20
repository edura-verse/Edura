import Link from 'next/link';
import { notFound } from 'next/navigation';
import { STATUS_LABEL, when } from '../../../../../lib/quiz';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead, Pill } from '../../../ui';

export const metadata = { title: 'Quiz attempts' };

interface Data {
  assessment: { id: string; title: string; published: boolean; totalMarks: number };
  quiz: { id: string; status: string; scoring: string; maxAttempts: number };
  attempts: {
    id: string;
    studentName: string;
    attemptNo: number;
    status: string;
    score: number | null;
    pendingManual: number;
    submittedAt: string | null;
    submitReason: string | null;
    counts: boolean;
  }[];
  notStarted: { userId: string; name: string }[];
}

export default async function AttemptsPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('assessments:read');
  const id = (await params).id;
  const d = await apiGet<Data>(`/quizzes/by-assessment/${id}/attempts`);
  if (!d) notFound();
  const waiting = d.attempts.filter((a) => a.status === 'submitted').length;
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/assessments/${id}`}>← {d.assessment.title}</Link>
        </p>
      </div>
      <PageHead
        title="Attempts"
        sub={`${d.attempts.length} attempt${d.attempts.length === 1 ? '' : 's'}${waiting ? ` · ${waiting} waiting for your marking` : ''}. Out of ${d.assessment.totalMarks}.`}
        actions={
          <Link className="btn secondary" href={`/assessments/${id}/analytics`}>
            See analytics
          </Link>
        }
      />
      {d.attempts.length === 0 ? (
        <p className="empty-state card">No student has attempted this quiz yet.</p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Attempt</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {d.attempts.map((a) => {
                  const [label, tone] = STATUS_LABEL[a.status] ?? [a.status, ''];
                  return (
                    <tr key={a.id}>
                      <td>
                        <strong>{a.studentName}</strong>
                      </td>
                      <td>
                        #{a.attemptNo}
                        {a.counts && d.quiz.maxAttempts > 1 && (
                          <small className="block muted">counts</small>
                        )}
                      </td>
                      <td className="muted">
                        {when(a.submittedAt) || '—'}
                        {a.submitReason === 'timeout' && (
                          <small className="block">ended by the clock</small>
                        )}
                      </td>
                      <td>
                        <Pill tone={tone as 'ok' | 'warn' | undefined}>
                          {label}
                          {a.pendingManual ? ` (${a.pendingManual})` : ''}
                        </Pill>
                      </td>
                      <td>{a.status === 'in_progress' ? '—' : (a.score ?? 0)}</td>
                      <td>
                        <Link
                          className="btn small secondary"
                          href={`/assessments/${id}/attempts/${a.id}`}
                        >
                          {a.status === 'submitted' ? 'Mark' : 'Open'}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {d.notStarted.length > 0 && (
        <section className="card">
          <header className="card-head">
            <h2>Not started ({d.notStarted.length})</h2>
          </header>
          <div className="card-body">
            <p className="muted">{d.notStarted.map((s) => s.name).join(', ')}</p>
          </div>
        </section>
      )}
    </div>
  );
}
