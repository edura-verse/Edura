import Link from 'next/link';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead } from '../../ui';
import { PART_LABEL } from './class-board';

export const metadata = { title: 'Class leaderboard' };

type Weights = Record<string, number>;
interface Board {
  class: { id: string; name: string };
  period: { termId: string | null; name: string };
  terms: { id: string; name: string }[];
  weights: Weights;
  parts: string[];
  rows: {
    rank: number;
    userId: string;
    name: string;
    score: number;
    parts: Record<string, number | null>;
  }[];
}

export default async function ClassLeaderboard({
  searchParams,
}: {
  searchParams: Promise<{ classId?: string; termId?: string }>;
}) {
  const session = await requirePermission('results:read');
  const { classId, termId } = await searchParams;
  const manage = can(session, 'results:manage');
  const issue = manage || can(session, 'results:enter');
  const [classes, b, weights] = await Promise.all([
    apiGet<{ id: string; name: string }[]>('/results/leaderboard/classes'),
    classId
      ? apiGet<Board>(
          `/results/leaderboard?classId=${encodeURIComponent(classId)}${termId ? `&termId=${encodeURIComponent(termId)}` : ''}`,
        )
      : null,
    manage ? apiGet<Weights>('/results/leaderboard/weights') : null,
  ]);
  const total = b ? b.parts.reduce((n, p) => n + (b.weights[p] ?? 0), 0) : 0;
  const link = (t?: string) => `/results/leaderboard?classId=${classId}${t ? `&termId=${t}` : ''}`;
  const tab = (on: boolean) => (on ? 'btn small' : 'btn small secondary');
  return (
    <div className="stack">
      <PageHead
        title="Class leaderboard"
        sub="Students ranked by a weighted score from exams, tests, quizzes, attendance, homework and behaviour."
      />
      {(classes ?? []).length === 0 ? (
        <p className="empty-state card">You have no classes this year to rank.</p>
      ) : (
        <form method="get" className="inline-form form card card-body">
          <label>
            Class
            <select name="classId" defaultValue={classId ?? ''} required>
              <option value="">Choose…</option>
              {(classes ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" type="submit">
            Open
          </button>
        </form>
      )}
      {classId && !b && <p className="alert">That class or term could not be opened.</p>}
      {b && (
        <>
          <div className="row">
            <Link className={tab(!termId)} href={link()}>
              Current term
            </Link>
            {b.terms.map((t) => (
              <Link key={t.id} className={tab(termId === t.id)} href={link(t.id)}>
                {t.name}
              </Link>
            ))}
            <Link className={tab(termId === 'year')} href={link('year')}>
              Whole year
            </Link>
          </div>
          {b.rows.length === 0 ? (
            <p className="empty-state card">Nobody is enrolled in {b.class.name}.</p>
          ) : b.parts.length === 0 ? (
            <p className="empty-state card">
              Nothing to rank yet: {b.class.name} has no published exams, tests or quizzes, no
              attendance, homework or behaviour records in {b.period.name}.
            </p>
          ) : (
            <section className="card">
              <header className="card-head">
                <h2>
                  {b.class.name} · {b.period.name}
                </h2>
                {issue && (
                  <Link
                    className="btn small"
                    href={`/results/certificates/new?classId=${b.class.id}&top3=${b.rows
                      .slice(0, 3)
                      .map((r) => r.userId)
                      .join(',')}`}
                  >
                    Issue certificates to top 3
                  </Link>
                )}
              </header>
              <p className="hint card-body">
                Score ={' '}
                {b.parts
                  .map(
                    (p) => `${PART_LABEL[p]} ${Math.round(((b.weights[p] ?? 0) / total) * 100)}%`,
                  )
                  .join(', ')}
                . Parts with no records for this class are left out.
              </p>
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>#</th>
                      <th>Student</th>
                      <th>Score</th>
                      {b.parts.map((p) => (
                        <th key={p}>{PART_LABEL[p]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r) => (
                      <tr key={r.userId}>
                        <td>{r.rank}</td>
                        <td>{r.name}</td>
                        <td>
                          <strong>{r.score}</strong>
                        </td>
                        {b.parts.map((p) => (
                          <td key={p}>{r.parts[p] ?? '—'}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
      {weights && (
        <section className="card">
          <header className="card-head">
            <h2>Weights</h2>
          </header>
          <div className="card-body">
            <p className="hint">
              How much each part counts, 0 to 100. Give at least one part more than 0. They are
              shares, so they need not add up to 100.
            </p>
            <DataForm
              endpoint="/results/leaderboard/weights"
              method="PUT"
              submit="Save weights"
              inline
              fields={Object.keys(PART_LABEL).map((p) => ({
                name: p,
                label: PART_LABEL[p] ?? p,
                type: 'number' as const,
                required: true,
                min: 0,
                max: 100,
                step: '1',
                defaultValue: weights[p] ?? 0,
              }))}
            />
          </div>
        </section>
      )}
    </div>
  );
}
