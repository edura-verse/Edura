/** Class leaderboard bits shared by the staff page and the student/guardian views. */
export const PART_LABEL: Record<string, string> = {
  exams: 'Exams',
  tests: 'Tests',
  quizzes: 'Quizzes',
  attendance: 'Attendance',
  homework: 'Homework',
  behaviour: 'Behaviour',
};

/** GET /results/leaderboard/mine: a student's class, the top 10 and their own place. */
export interface MyBoard {
  class: { id: string; name: string };
  period: { name: string };
  top: { rank: number; name: string; score: number; you: boolean }[];
  you: { rank: number; score: number; of: number } | null;
}

/** `child`: a guardian's view, naming the child instead of "you". */
export function ClassBoard({ b, child }: { b: MyBoard | null; child?: string }) {
  if (!b)
    return <p className="empty-state card">Not in a class yet, so there is no class board.</p>;
  if (!b.top.length || b.top.every((r) => r.score === 0))
    return (
      <p className="empty-state card">
        No marks, attendance or homework for {b.class.name} in {b.period.name} yet.
      </p>
    );
  return (
    <section className="card">
      <header className="card-head">
        <h2>
          {b.class.name} · {b.period.name}
        </h2>
      </header>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Student</th>
              <th>Score</th>
            </tr>
          </thead>
          <tbody>
            {b.top.map((r) => (
              <tr key={`${r.rank}${r.name}`} className={r.you ? 'row-you' : undefined}>
                <td>{r.rank}</td>
                <td>
                  <strong>{r.name}</strong>
                  {r.you && <small className="block muted">{child ? 'your child' : 'you'}</small>}
                </td>
                <td>{r.score}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {b.you && (
        <p className="hint card-body">
          {child ? `${child} is` : 'You are'} #{b.you.rank} of {b.you.of}.
        </p>
      )}
    </section>
  );
}
