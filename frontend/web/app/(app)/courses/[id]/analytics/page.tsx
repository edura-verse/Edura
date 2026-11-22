import Link from 'next/link';
import { notFound } from 'next/navigation';
import { skillLabel } from '../../../../../lib/learning';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { Bar, PageHead, Stat } from '../../../ui';

export const metadata = { title: 'Course analytics' };

interface A {
  course: { id: string; name: string };
  learners: { enrolled: number; active: number; inactive: { userId: string; name: string }[] };
  engagement: { averageStreak: number; onAStreak: number };
  learningTime: { totalMinutes: number; averageMinutesPerLearner: number };
  lessons: {
    id: string;
    title: string;
    completed: number;
    incomplete: number;
    percent: number;
    averageMinutes: number;
  }[];
  completion: number;
  quizzes: {
    assessmentId: string;
    title: string;
    started: number;
    averagePercent: number | null;
  }[];
  accuracyTrend: { weekOf: string; accuracy: number }[];
  skillGaps: {
    skill: string;
    students: number;
    answered: number;
    accuracy: number | null;
    weakStudents: number;
  }[];
  needHelp: { userId: string; name: string; skills: string[] }[];
  leaderboard: { userId: string; name: string; points: number }[];
}
export default async function CourseAnalyticsPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('assessments:read');
  const id = (await params).id;
  const a = await apiGet<A>(`/learning/analytics/courses/${id}`);
  if (!a) notFound();
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href={`/courses/${id}`}>← {a.course.name}</Link>
        </p>
      </div>
      <PageHead
        title="Course analytics"
        sub="Figures come from lessons finished, quizzes taken and activity recorded."
      />
      <dl className="stats">
        <Stat label="Learners" value={a.learners.enrolled} icon="students" />
        <Stat label="Active this week" value={a.learners.active} icon="attendance" hue="green" />
        <Stat label="Lessons finished" value={`${a.completion}%`} icon="courses" hue="orange" />
        <Stat
          label="Time spent"
          value={`${a.learningTime.totalMinutes} min`}
          icon="calendar"
          hue="teal"
        />
      </dl>
      <p className="hint">
        Average {a.learningTime.averageMinutesPerLearner} minutes per learner ·{' '}
        {a.engagement.onAStreak} on a streak of 3+ days (average streak {a.engagement.averageStreak}
        ).
      </p>

      <section className="card">
        <header className="card-head">
          <h2>Lessons</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Lesson</th>
                <th>Finished</th>
                <th>Not yet</th>
                <th>Average time</th>
              </tr>
            </thead>
            <tbody>
              {a.lessons.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    No published lessons yet.
                  </td>
                </tr>
              )}
              {a.lessons.map((l) => (
                <tr key={l.id}>
                  <td>{l.title}</td>
                  <td>
                    <span className="row quiz-meter">
                      <Bar percent={l.percent} /> {l.completed} ({l.percent}%)
                    </span>
                  </td>
                  <td>{l.incomplete}</td>
                  <td>{l.averageMinutes} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <header className="card-head">
            <h2>Quizzes</h2>
          </header>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Quiz</th>
                  <th>Taken by</th>
                  <th>Average</th>
                </tr>
              </thead>
              <tbody>
                {a.quizzes.length === 0 && (
                  <tr>
                    <td colSpan={3} className="muted">
                      No online quizzes.
                    </td>
                  </tr>
                )}
                {a.quizzes.map((q) => (
                  <tr key={q.assessmentId}>
                    <td>
                      <Link href={`/assessments/${q.assessmentId}/analytics`}>{q.title}</Link>
                    </td>
                    <td>{q.started}</td>
                    <td>{q.averagePercent === null ? '—' : `${q.averagePercent}%`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Accuracy by week</h2>
          </header>
          <div className="card-body">
            {a.accuracyTrend.length === 0 ? (
              <p className="muted">No marked answers yet.</p>
            ) : (
              <ul className="quiz-hist">
                {a.accuracyTrend.map((t) => (
                  <li key={t.weekOf}>
                    <span className="muted">{t.weekOf}</span>
                    <Bar percent={t.accuracy} />
                    <strong>{t.accuracy}%</strong>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>

      <section className="card">
        <header className="card-head">
          <h2>Skill gaps</h2>
          <span className="muted">Weakest first</span>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Skill</th>
                <th>Learners</th>
                <th>Answered</th>
                <th>Accuracy</th>
                <th>Struggling</th>
              </tr>
            </thead>
            <tbody>
              {a.skillGaps.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted">
                    Tag quiz questions with a skill to see gaps here.
                  </td>
                </tr>
              )}
              {a.skillGaps.map((k) => (
                <tr key={k.skill}>
                  <td>{skillLabel(k.skill)}</td>
                  <td>{k.students}</td>
                  <td>{k.answered}</td>
                  <td>{k.accuracy === null ? '—' : `${k.accuracy}%`}</td>
                  <td>{k.weakStudents}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="grid-2">
        <section className="card">
          <header className="card-head">
            <h2>Who needs help</h2>
          </header>
          <ul className="plain-list card-body stack-sm">
            {a.needHelp.length === 0 && (
              <li className="muted">Nobody is below the practice mark on any skill.</li>
            )}
            {a.needHelp.map((n) => (
              <li key={n.userId}>
                <Link href={`/students/${n.userId}`}>{n.name}</Link>
                <small className="block muted">{n.skills.map(skillLabel).join(', ')}</small>
              </li>
            ))}
          </ul>
        </section>
        <section className="card">
          <header className="card-head">
            <h2>Not active this week</h2>
          </header>
          <ul className="plain-list card-body stack-sm">
            {a.learners.inactive.length === 0 && (
              <li className="muted">Everyone has been active.</li>
            )}
            {a.learners.inactive.map((n) => (
              <li key={n.userId}>
                <Link href={`/students/${n.userId}`}>{n.name}</Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card">
        <header className="card-head">
          <h2>Leaderboard</h2>
        </header>
        <ol className="card-body stack-sm">
          {a.leaderboard.length === 0 && <li className="muted">No points yet.</li>}
          {a.leaderboard.map((r) => (
            <li key={r.userId}>
              {r.name} · <strong>{r.points}</strong> points
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
