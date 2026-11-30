'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { messageFor, send } from '../../../../lib/client';
import { describeSolution } from '../../../../lib/quiz';
import { Reward } from '../../../icons';
import { QuestionInput, type SQuestion } from '../../quizzes/question-input';

export type Due = Omit<SQuestion, 'id' | 'parentId'> & { questionId: string; quiz: string };
interface Result {
  correct: boolean;
  fraction: number;
  points: number;
  badges: string[];
  nextDue: string;
  solution: unknown;
  explanation: string | null;
}

/** One question at a time: answer, see whether it was right and why, then move on. The server marks it. */
export function Reviser({ items }: { items: Due[] }) {
  const router = useRouter();
  const [at, setAt] = useState(0);
  const [value, setValue] = useState<unknown>(undefined);
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [score, setScore] = useState(0);
  const q = items[at];

  if (!q) {
    return (
      <section className="card">
        <div className="card-body stack-sm">
          <h2>All done for now</h2>
          <p>
            You got {score} of {items.length} right. These questions will come back when it is time.
          </p>
          <div className="row">
            <button type="button" className="btn" onClick={() => router.push('/learn')}>
              Back to my learning
            </button>
          </div>
        </div>
      </section>
    );
  }

  async function check() {
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', `/learning/revise/${(q as Due).questionId}`, {
      answer: value ?? '',
    });
    setBusy(false);
    if (!ok) return setErr(messageFor(data.code as string | undefined));
    setResult(data as unknown as Result);
    if ((data as unknown as Result).correct) setScore((s) => s + 1);
  }

  return (
    <section className="card quiz-q">
      <div className="card-body stack-sm">
        <header className="quiz-qhead">
          <strong>
            Question {at + 1} of {items.length}
          </strong>
          <span className="muted">From: {q.quiz}</span>
        </header>
        <p className="quiz-prompt">{q.prompt}</p>
        <QuestionInput
          q={{ ...q, id: q.questionId, parentId: null }}
          value={value}
          onChange={setValue}
          disabled={Boolean(result)}
        />
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
        {result ? (
          <div className="stack-sm" role="status">
            <p className={result.correct ? 'status ok' : 'status warn'}>
              {result.correct
                ? 'Correct.'
                : result.fraction > 0
                  ? 'Partly right.'
                  : 'Not this time.'}
              {result.points > 0 && ` +${result.points} points`}
              {result.badges.map((b) => (
                <span key={b}>
                  {' '}
                  <Reward name="medal" size={16} /> {b}
                </span>
              ))}
            </p>
            {!result.correct && <p>Answer: {describeSolution(q.type, result.solution)}</p>}
            {result.explanation && <p className="hint">{result.explanation}</p>}
            <p className="hint">You will see this again on {result.nextDue}.</p>
            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setAt(at + 1);
                  setValue(undefined);
                  setResult(null);
                }}
              >
                {at + 1 < items.length ? 'Next question' : 'Finish'}
              </button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button
              type="button"
              className="btn"
              onClick={check}
              disabled={busy || value === undefined}
            >
              {busy ? 'Checking…' : 'Check my answer'}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
