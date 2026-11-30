'use client';

import Link from 'next/link';
import { useState } from 'react';
import { messageFor, send } from '../../../../../lib/client';
import { Reward } from '../../../../icons';
import { ResultView, type Review } from '../../result-view';

export interface Q {
  id: string;
  prompt: string;
  display: string | null;
  options: { id: string; text: string }[];
}
interface Done {
  score: number;
  total: number;
  points: number;
  badges: string[];
  review: Review[];
}

/** One big question at a time. The answers are sent together at the end and marked by the server. */
export function Play({ id, questions }: { id: string; questions: Q[] }) {
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const q = questions[at];

  if (done) {
    return (
      <div className="stack">
        <ResultView
          score={done.score}
          total={done.total}
          review={done.review}
          points={done.points}
        />
        {done.badges.length > 0 && (
          <p role="status" className="status ok">
            <Reward name="medal" size={18} /> New badge: {done.badges.join(', ')}
          </p>
        )}
        <div className="row">
          <Link className="btn" href="/literacy">
            More activities
          </Link>
        </div>
      </div>
    );
  }
  if (!q) return null;
  const last = at === questions.length - 1;

  async function finish() {
    setBusy(true);
    setErr(null);
    const { ok, data } = await send('POST', `/literacy/sessions/${id}/finish`, { answers });
    setBusy(false);
    if (ok) setDone(data as unknown as Done);
    else setErr(messageFor(data.code as string | undefined));
  }

  return (
    <section className="card">
      <div className="card-body stack">
        <p className="muted" role="status">
          Question {at + 1} of {questions.length}
        </p>
        <p className="literacy-prompt">{q.prompt}</p>
        {q.display && (
          <p className="literacy-display" role="img" aria-label={q.display}>
            {q.display}
          </p>
        )}
        <fieldset className="literacy-options">
          <legend className="sr-only">Choose an answer</legend>
          {q.options.map((o) => (
            <label
              key={o.id}
              className={answers[q.id] === o.id ? 'literacy-option chosen' : 'literacy-option'}
            >
              <input
                type="radio"
                className="sr-only"
                name={q.id}
                checked={answers[q.id] === o.id}
                onChange={() => setAnswers({ ...answers, [q.id]: o.id })}
              />
              {o.text}
            </label>
          ))}
        </fieldset>
        {err && (
          <p role="alert" className="alert">
            {err}
          </p>
        )}
        <div className="row">
          <button
            type="button"
            className="btn secondary"
            disabled={at === 0}
            onClick={() => setAt(at - 1)}
          >
            Back
          </button>
          {last ? (
            <button type="button" className="btn" disabled={busy} onClick={finish}>
              {busy ? 'Marking…' : 'Finish'}
            </button>
          ) : (
            <button type="button" className="btn" onClick={() => setAt(at + 1)}>
              Next
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
