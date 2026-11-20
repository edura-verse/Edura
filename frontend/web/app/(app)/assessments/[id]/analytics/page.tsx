import Link from 'next/link';
import { notFound } from 'next/navigation';
import { typeLabel } from '../../../../../lib/quiz';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { Bar, PageHead, Stat } from '../../../ui';

export const metadata = { title: 'Quiz analytics' };

interface Data {
  assessment: { id: string; title: string; totalMarks: number; published: boolean };
  participation: {
    enrolled: number;
    started: number;
    completed: number;
    inProgress: number;
    awaitingMarking: number;
  };
  scores: {
    count: number;
    average: number | null;
    median: number | null;
    highest: number | null;
    lowest: number | null;
    distribution: { from: number; to: number; students: number }[];
  };
  questions: {
    id: string;
    type: string;
    prompt: string;
    points: number;
    attempts: number;
    answered: number;
    skipped: number;
    percentCorrect: number | null;
    awaitingMarking: number;
    distractors?: { id: string; text: string; chosen: number; correct: boolean }[];
  }[];
}

export default async function AnalyticsPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('assessments:read');
  const id = (await params).id;
  const d = await apiGet<Data>(`/quizzes/by-assessment/${id}/analytics`);
  if (!d) notFound();
  const { participation: p, scores: s } = d;
  const top = Math.max(1, ...s.distribution.map((b) => b.students));
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/assessments/${id}`}>← {d.assessment.title}</Link>
        </p>
      </div>
      <PageHead
        title="Quiz analytics"
        sub={`${d.assessment.title}, out of ${d.assessment.totalMarks}. Figures come from submitted attempts.`}
        actions={
          <Link className="btn secondary" href={`/assessments/${id}/attempts`}>
            All attempts
          </Link>
        }
      />

      <dl className="stats">
        <Stat label="Students taking it" value={`${p.started} of ${p.enrolled}`} icon="students" />
        <Stat label="Completed" value={p.completed} icon="assessments" hue="green" />
        <Stat label="Average score" value={s.average ?? '—'} icon="chart" hue="orange" />
        <Stat
          label="Highest / lowest"
          value={s.highest === null ? '—' : `${s.highest} / ${s.lowest}`}
          icon="chart"
          hue="teal"
        />
      </dl>
      {(p.inProgress > 0 || p.awaitingMarking > 0) && (
        <p className="hint">
          {p.inProgress > 0 && `${p.inProgress} still in progress. `}
          {p.awaitingMarking > 0 &&
            `${p.awaitingMarking} attempt(s) waiting for your marking, not yet counted.`}
        </p>
      )}

      <section className="card">
        <header className="card-head">
          <h2>Score distribution</h2>
          <span className="muted">
            {s.count} marked student{s.count === 1 ? '' : 's'}
            {s.median !== null ? ` · median ${s.median}` : ''}
          </span>
        </header>
        <div className="card-body">
          {s.count === 0 ? (
            <p className="empty-state">No marked attempts yet.</p>
          ) : (
            <ul className="quiz-hist">
              {s.distribution.map((b) => (
                <li key={b.from}>
                  <span className="muted">
                    {b.from}–{b.to}%
                  </span>
                  <span className="bar">
                    <span
                      className="bar-fill good"
                      style={{ width: `${(b.students / top) * 100}%` }}
                    />
                  </span>
                  <strong>{b.students}</strong>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      <section className="card">
        <header className="card-head">
          <h2>Question by question</h2>
          <span className="muted">Share of the available marks the class earned</span>
        </header>
        <div className="card-body stack">
          {d.questions.length === 0 && <p className="empty-state">No questions.</p>}
          {d.questions.map((q, i) => (
            <article key={q.id} className="stack-sm">
              <header className="quiz-qhead">
                <strong>
                  {i + 1}. {q.prompt}
                </strong>
                <span className="muted">
                  {typeLabel(q.type)} · {q.points} mark{q.points === 1 ? '' : 's'}
                </span>
              </header>
              <div className="row quiz-meter">
                <Bar percent={q.percentCorrect} />
                <strong>
                  {q.percentCorrect === null ? 'Not marked yet' : `${q.percentCorrect}%`}
                </strong>
                <span className="muted">
                  {q.answered} answered · {q.skipped} skipped
                  {q.awaitingMarking > 0 ? ` · ${q.awaitingMarking} to mark` : ''}
                </span>
              </div>
              {q.distractors && (
                <ul className="quiz-opts-stat">
                  {q.distractors.map((o) => (
                    <li key={o.id} className={o.correct ? 'right' : ''}>
                      <span>
                        {o.text}
                        {o.correct && <small className="muted"> (correct)</small>}
                      </span>
                      <strong>{o.chosen}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      </section>
    </div>
  );
}
