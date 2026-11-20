import Link from 'next/link';
import { forbidden } from 'next/navigation';
import { when } from '../../../lib/quiz';
import { apiGet, requireSession } from '../../../lib/session';
import { PageHead, Pill } from '../ui';

export const metadata = { title: 'My quizzes' };

interface Quiz {
  id: string;
  title: string;
  course: string;
  status: string;
  opensAt: string | null;
  closesAt: string | null;
  durationMinutes: number | null;
  maxAttempts: number;
  attemptsUsed: number;
  openAttemptId: string | null;
  lastAttemptId: string | null;
  published: boolean;
  totalMarks: number;
  score: number | null;
}

/** What to do next with a quiz, and where it leads. */
function next(q: Quiz): { label: string; href: string } | null {
  if (q.openAttemptId) return { label: 'Continue', href: `/quizzes/attempt/${q.openAttemptId}` };
  if (q.status === 'live' && q.attemptsUsed < q.maxAttempts) {
    return { label: q.attemptsUsed ? 'Try again' : 'Start', href: `/quizzes/${q.id}` };
  }
  if (q.lastAttemptId) {
    return {
      label: q.published ? 'See result' : 'View',
      href: `/quizzes/attempt/${q.lastAttemptId}`,
    };
  }
  return null;
}

export default async function MyQuizzesPage() {
  const session = await requireSession();
  if (!session.roles.includes('student')) forbidden();
  const quizzes = (await apiGet<Quiz[]>('/quizzes/mine')) ?? [];
  return (
    <div className="stack">
      <PageHead title="My quizzes" sub="Quizzes your teachers have opened for you." />
      {quizzes.length === 0 ? (
        <p className="empty-state card">
          No quizzes yet. When a teacher opens one, it appears here.
        </p>
      ) : (
        <section className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Quiz</th>
                  <th>When</th>
                  <th>Attempts</th>
                  <th>Result</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {quizzes.map((q) => {
                  const go = next(q);
                  return (
                    <tr key={q.id}>
                      <td>
                        <Link href={`/quizzes/${q.id}`}>
                          <strong>{q.title}</strong>
                        </Link>
                        <small className="block muted">
                          {q.course}
                          {q.durationMinutes ? ` · ${q.durationMinutes} min` : ''}
                        </small>
                      </td>
                      <td className="muted">
                        {q.status === 'closed'
                          ? 'Closed'
                          : q.closesAt
                            ? `Until ${when(q.closesAt)}`
                            : 'Open'}
                      </td>
                      <td>
                        {q.attemptsUsed} of {q.maxAttempts}
                      </td>
                      <td>
                        {q.published && q.score !== null ? (
                          <strong>
                            {q.score} / {q.totalMarks}
                          </strong>
                        ) : q.attemptsUsed ? (
                          <Pill>Waiting for your teacher</Pill>
                        ) : (
                          <span className="muted">Not taken</span>
                        )}
                      </td>
                      <td>
                        {go && (
                          <Link className="btn small" href={go.href}>
                            {go.label}
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
