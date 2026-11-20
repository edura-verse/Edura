import Link from 'next/link';
import { forbidden, notFound } from 'next/navigation';
import { describeAnswer, describeSolution, pieces, when } from '../../../../../lib/quiz';
import { apiGet, requireSession } from '../../../../../lib/session';
import { Media } from '../../../media';
import { PageHead } from '../../../ui';
import { DrawingCanvas, type Stroke } from '../../drawing-canvas';
import type { SQuestion } from '../../question-input';
import { type TakeData, Taker } from './taker';

export const metadata = { title: 'Quiz attempt' };

interface Header {
  quiz: { id: string; title: string; course: string; instructions: string | null };
  attempt: { id: string; attemptNo: number; status: string; submittedAt: string | null };
}
type Payload =
  | ({ mode: 'take' } & Header & TakeData)
  | ({ mode: 'waiting' } & Header)
  | ({
      mode: 'review';
      score: number | null;
      totalMarks: number;
      feedback: string | null;
      showAnswers: boolean;
      questions: (SQuestion & {
        answer: unknown;
        awarded: number | null;
        feedback: string | null;
        solution?: unknown;
        explanation?: string | null;
      })[];
    } & Header);

export default async function AttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const session = await requireSession();
  if (!session.roles.includes('student')) forbidden();
  const d = await apiGet<Payload>(`/quizzes/my-attempts/${(await params).attemptId}`);
  if (!d) notFound();

  if (d.mode === 'take') return <Taker data={d} />;

  const back = (
    <p>
      <Link href="/quizzes">← My quizzes</Link>
    </p>
  );

  if (d.mode === 'waiting') {
    return (
      <div className="stack narrow-page">
        <div className="page-head">{back}</div>
        <PageHead title={d.quiz.title} sub={d.quiz.course} />
        <section className="card">
          <div className="card-body stack-sm">
            <h2>Your answers are in</h2>
            <p>
              Submitted {when(d.attempt.submittedAt)}. Your teacher will mark the quiz and publish
              the results. You will see your score here once they do.
            </p>
            <div className="row">
              <Link className="btn secondary" href={`/quizzes/${d.quiz.id}`}>
                Back to the quiz
              </Link>
            </div>
          </div>
        </section>
      </div>
    );
  }

  let n = 0;
  return (
    <div className="stack narrow-page">
      <div className="page-head">{back}</div>
      <PageHead title={d.quiz.title} sub={`${d.quiz.course} · attempt ${d.attempt.attemptNo}`} />
      <section className="card">
        <div className="card-body stack-sm">
          <h2>
            Score: {d.score ?? 0} / {d.totalMarks}
          </h2>
          {d.feedback && <p>{d.feedback}</p>}
        </div>
      </section>
      {d.questions.map((q) => {
        if (q.type === 'passage') {
          return (
            <section key={q.id} className="card quiz-q">
              <div className="card-body stack-sm">
                <h2>{q.prompt}</h2>
                <p className="quiz-passage">{String(q.view.text ?? '')}</p>
              </div>
            </section>
          );
        }
        n += 1;
        const full = q.awarded !== null && q.awarded >= q.points;
        return (
          <section key={q.id} className={q.parentId ? 'card quiz-q quiz-child' : 'card quiz-q'}>
            <div className="card-body stack-sm">
              <header className="quiz-qhead">
                <strong>Question {n}</strong>
                <span className={full ? 'status ok' : 'status warn'}>
                  {q.awarded ?? 0} / {q.points}
                </span>
              </header>
              <p className="quiz-prompt">{q.prompt}</p>
              {q.media && q.type !== 'drawing' && <Media file={q.media} />}
              {q.type === 'drawing' && (
                <DrawingCanvas
                  width={Number(q.view.width ?? 600)}
                  height={Number(q.view.height ?? 400)}
                  strokes={((q.answer as { strokes?: Stroke[] } | null)?.strokes ?? []) as Stroke[]}
                  background={q.media?.kind === 'image' ? q.media.id : null}
                  readOnly
                />
              )}
              <dl className="kv">
                <dt>Your answer</dt>
                <dd>{describeAnswer(q.type, pieces(q.type, q.view), q.answer)}</dd>
                {d.showAnswers && q.solution !== undefined && (
                  <>
                    <dt>Correct answer</dt>
                    <dd>{describeSolution(q.type, q.solution)}</dd>
                  </>
                )}
              </dl>
              {q.explanation && <p className="hint">{q.explanation}</p>}
              {q.feedback && (
                <p className="notice-ok card-body">
                  <strong>Teacher:</strong> {q.feedback}
                </p>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
