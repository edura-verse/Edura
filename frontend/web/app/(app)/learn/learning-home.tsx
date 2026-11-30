import Link from 'next/link';
import { type Profile, skillLabel, TROPHY_LABEL } from '../../../lib/learning';
import { Reward } from '../../icons';
import { Bar, Card, Pill, Stat } from '../ui';

/**
 * One student's learning at a glance. Used for a student's own home, a teacher's "view as student"
 * preview, and a guardian's summary of a child: everything on it is read-only.
 */
export function LearningHome({ p, own }: { p: Profile; own: boolean }) {
  const goal = Math.min(100, Math.round((p.today.done / Math.max(1, p.today.goal)) * 100));
  return (
    <div className="stack">
      <dl className="stats">
        <Stat label="Points" value={p.points.total} icon="chart" hue="orange" />
        <Stat label="This week" value={p.points.thisWeek} icon="chart" hue="teal" />
        <Stat
          label="Learning streak"
          value={`${p.streak.days} day${p.streak.days === 1 ? '' : 's'}`}
          icon="calendar"
          hue="green"
        />
        <Stat
          label="Today"
          value={`${p.today.done} of ${p.today.goal}`}
          icon="assessments"
          hue="blue"
        />
      </dl>
      <section className="card">
        <div className="card-body stack-sm">
          <div className="row quiz-meter">
            <strong>Daily goal</strong>
            <Bar percent={goal} />
            <span className="muted">
              {p.today.done >= p.today.goal
                ? 'Done for today'
                : `${p.today.goal - p.today.done} more today (a lesson, a quiz or a revision question)`}
            </span>
          </div>
        </div>
      </section>

      {own && p.revisionsDue > 0 && (
        <p className="notice">
          <span>
            <strong>{p.revisionsDue}</strong> question{p.revisionsDue === 1 ? '' : 's'} to revise
            today.
          </span>
          <Link className="btn small" href="/learn/revise">
            Start revising
          </Link>
        </p>
      )}

      <Card title="My courses">
        {p.courses.length === 0 ? (
          <p className="empty-state">Not in any course yet.</p>
        ) : (
          <ul className="plain-list stack-sm">
            {p.courses.map((c) => (
              <li key={c.id} className="row quiz-meter">
                {own ? (
                  <Link href={`/learn/course/${c.id}`}>{c.name}</Link>
                ) : (
                  <strong>{c.name}</strong>
                )}
                <Bar percent={c.percent} />
                <span className="muted">
                  {c.done} of {c.total} lessons
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {own && p.recommended.length > 0 && (
        <Card title="Up next">
          <ul className="plain-list stack-sm">
            {p.recommended.map((r) => (
              <li key={r.id}>
                <Link href={`/learn/lesson/${r.id}`}>{r.title}</Link>
                <small className="block muted">
                  {r.course}
                  {r.skill && p.skills.find((s) => s.skill === r.skill)?.status === 'weak'
                    ? ' · recommended: you can improve this skill'
                    : ''}
                </small>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid-2">
        <Card title="Badges">
          {p.badges.earned.length === 0 && (
            <p className="muted">No badges yet. Finish a lesson to earn your first.</p>
          )}
          <ul className="plain-list stack-sm">
            {p.badges.earned.map((b) => (
              <li key={b.name}>
                <strong className="level-title">
                  <Reward name="medal" size={18} /> {b.name}
                </strong>
                <small className="block muted">{b.description}</small>
              </li>
            ))}
          </ul>
          {p.badges.next.length > 0 && (
            <>
              <h3>Coming up</h3>
              <ul className="plain-list stack-sm">
                {p.badges.next.slice(0, 4).map((b) => (
                  <li key={b.name} className="row quiz-meter">
                    <span>{b.name}</span>
                    <Bar percent={Math.round((b.current / b.threshold) * 100)} />
                    <span className="muted">
                      {b.current}/{b.threshold}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card title="Quiz trophies">
          <ul className="plain-list stack-sm">
            {(Object.keys(TROPHY_LABEL) as (keyof typeof TROPHY_LABEL)[]).map((t) => (
              <li key={t} className="row quiz-meter">
                <span className="level-title">
                  <Reward size={18} /> {TROPHY_LABEL[t]}
                </span>
                <strong>{p.trophies[t]}</strong>
              </li>
            ))}
          </ul>
          <p className="hint">
            Bronze 50%, Silver 65%, Gold 80%, Platinum 90% on a published quiz.
          </p>
        </Card>
      </div>

      <Card title="Skills">
        {p.skills.length === 0 ? (
          <p className="muted">Skills appear here as quizzes and activities are answered.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Skill</th>
                  <th>Answered</th>
                  <th>Accuracy</th>
                  <th>Level</th>
                </tr>
              </thead>
              <tbody>
                {p.skills.map((s) => (
                  <tr key={s.skill}>
                    <td>{skillLabel(s.skill)}</td>
                    <td>{s.answered}</td>
                    <td>{s.accuracy}%</td>
                    <td>
                      <Pill
                        tone={
                          s.status === 'mastered' ? 'ok' : s.status === 'weak' ? 'warn' : undefined
                        }
                      >
                        {s.status === 'mastered'
                          ? 'Mastered'
                          : s.status === 'weak'
                            ? 'Needs practice'
                            : 'Learning'}
                      </Pill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">
          Mastered: 5 or more answered at 85% or better. Needs practice: 3 or more answered under
          50%.
        </p>
      </Card>
    </div>
  );
}
