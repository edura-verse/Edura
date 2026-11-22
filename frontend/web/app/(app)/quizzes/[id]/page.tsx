import Link from 'next/link';
import { forbidden, notFound } from 'next/navigation';
import { STATUS_LABEL, when } from '../../../../lib/quiz';
import { apiGet, requireSession } from '../../../../lib/session';
import { PageHead, Pill } from '../../ui';
import { StartButton } from './start-button';

export const metadata = { title: 'Quiz' };

interface Info {
  id: string;
  title: string;
  course: string;
  status: string;
  instructions: string | null;
  opensAt: string | null;
  closesAt: string | null;
  durationMinutes: number | null;
  maxAttempts: number;
  totalMarks: number;
  published: boolean;
  attempts: {
    id: string;
    attemptNo: number;
    status: string;
    submittedAt: string | null;
    score: number | null;
  }[];
  openAttemptId: string | null;
  cannotStart: string | null;
}

const WHY: Record<string, string> = {
  QUIZ_NOT_LIVE: 'This quiz is closed.',
  QUIZ_NOT_OPEN: 'This quiz is not open right now. Check its opening and closing times.',
  QUIZ_NO_ATTEMPTS_LEFT: 'You have used all your attempts.',
};

export default async function QuizPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession();
  if (!session.roles.includes('student')) forbidden();
  const q = await apiGet<Info>(`/quizzes/mine/${(await params).id}`);
  if (!q) notFound();
  return (
    <div className="stack narrow-page">
      <div className="page-head">
        <p>
          <Link href="/quizzes">← My quizzes</Link>
        </p>
      </div>
      <PageHead title={q.title} sub={`${q.course} · ${q.totalMarks} marks`} />
      <section className="card">
        <div className="card-body stack-sm">
          {q.instructions && <p className="quiz-instructions">{q.instructions}</p>}
          <dl className="kv">
            <dt>Time limit</dt>
            <dd>{q.durationMinutes ? `${q.durationMinutes} minutes` : 'None'}</dd>
            <dt>Attempts</dt>
            <dd>
              {q.attempts.length} used of {q.maxAttempts}
            </dd>
            {q.opensAt && (
              <>
                <dt>Opens</dt>
                <dd>{when(q.opensAt)}</dd>
              </>
            )}
            {q.closesAt && (
              <>
                <dt>Closes</dt>
                <dd>{when(q.closesAt)}</dd>
              </>
            )}
          </dl>
          {q.openAttemptId || !q.cannotStart ? (
            <div className="row">
              <StartButton quizId={q.id} resume={Boolean(q.openAttemptId)} />
            </div>
          ) : (
            <p className="muted">{WHY[q.cannotStart] ?? 'You cannot start this quiz.'}</p>
          )}
          {!q.openAttemptId && !q.cannotStart && q.durationMinutes && (
            <p className="hint">
              The clock starts when you press Start and does not stop if you leave the page.
            </p>
          )}
        </div>
      </section>

      {q.attempts.length > 0 && (
        <section className="card">
          <header className="card-head">
            <h2>Your attempts</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Attempt</th>
                  <th>Submitted</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {q.attempts.map((a) => {
                  const [label, tone] = STATUS_LABEL[a.status] ?? [a.status, ''];
                  return (
                    <tr key={a.id}>
                      <td>#{a.attemptNo}</td>
                      <td className="muted">{when(a.submittedAt)}</td>
                      <td>
                        <Pill tone={tone as 'ok' | 'warn' | undefined}>
                          {a.status === 'in_progress' ? label : 'Submitted'}
                        </Pill>
                      </td>
                      <td>
                        {a.score !== null ? (
                          <strong>
                            {a.score} / {q.totalMarks}
                          </strong>
                        ) : (
                          <span className="muted">After your teacher publishes</span>
                        )}
                      </td>
                      <td>
                        <Link className="btn small secondary" href={`/quizzes/attempt/${a.id}`}>
                          {a.status === 'in_progress' ? 'Continue' : 'Open'}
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
    </div>
  );
}
