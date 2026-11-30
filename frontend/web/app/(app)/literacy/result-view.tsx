import { Icon, Reward } from '../../icons';

export interface Review {
  id: string;
  prompt: string;
  display: string | null;
  options: { id: string; text: string }[];
  correctId: string;
  yourId: string | null;
  correct: boolean;
}

/** What the child got right and wrong, with the right answer beside each miss. */
export function ResultView({
  score,
  total,
  review,
  points,
}: {
  score: number;
  total: number;
  review: Review[];
  points?: number;
}) {
  return (
    <div className="stack">
      <section className="card">
        <div className="card-body stack-sm literacy-score">
          <h2>
            {score} out of {total} {score >= total * 0.8 && <Reward size={24} />}
          </h2>
          {points !== undefined && points > 0 && <p>You earned {points} points.</p>}
        </div>
      </section>
      <section className="card">
        <ul className="plain-list card-body stack-sm">
          {review.map((r) => (
            <li key={r.id} className="literacy-review">
              <span className={r.correct ? 'mark-ok' : 'mark-bad'}>
                <Icon name={r.correct ? 'check' : 'close'} size={18} />
              </span>
              <span className="literacy-display small">{r.display ?? ''}</span>
              <span>
                {r.prompt}
                <small className="block muted">
                  {r.correct
                    ? 'Right'
                    : `You said “${r.options.find((o) => o.id === r.yourId)?.text ?? 'nothing'}”. The answer is “${r.options.find((o) => o.id === r.correctId)?.text}”.`}
                </small>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
