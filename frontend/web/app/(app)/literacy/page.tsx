import Link from 'next/link';
import { apiClasses, apiGet, can, requireSession } from '../../../lib/session';
import { PageHead, Pill } from '../ui';
import { AssignForm } from './assign-form';
import { PracticeButton } from './practice-button';

export const metadata = { title: 'Early literacy' };

interface Mine {
  activities: { id: string; name: string; description: string }[];
  assignments: {
    id: string;
    activity: string;
    level: number;
    dueOn: string | null;
    done: boolean;
    best: number | null;
  }[];
  progress: {
    activity: string;
    level: number;
    attempts: number;
    best: number | null;
    total: number;
  }[];
}
interface Given {
  id: string;
  activity: string;
  level: number;
  dueOn: string | null;
  students: number;
  done: number;
}

export default async function LiteracyPage() {
  const session = await requireSession();
  const name = (activities: { id: string; name: string }[], id: string) =>
    activities.find((a) => a.id === id)?.name ?? id;

  if (session.roles.includes('student')) {
    const m = await apiGet<Mine>('/literacy/mine');
    if (!m) return <p className="empty-state card">Activities are not available yet.</p>;
    return (
      <div className="stack">
        <PageHead
          title="Letters, words and numbers"
          sub="Short activities with ten questions each. Pick one and play!"
        />
        {m.assignments.some((a) => !a.done) && (
          <section className="card">
            <header className="card-head">
              <h2>From your teacher</h2>
            </header>
            <ul className="plain-list card-body stack-sm">
              {m.assignments
                .filter((a) => !a.done)
                .map((a) => (
                  <li key={a.id} className="row quiz-meter">
                    <strong>{name(m.activities, a.activity)}</strong>
                    <span className="muted">
                      level {a.level}
                      {a.dueOn ? ` · due ${a.dueOn}` : ''}
                    </span>
                    <PracticeButton
                      body={{ activity: a.activity, level: a.level, assignmentId: a.id }}
                      label="Play"
                    />
                  </li>
                ))}
            </ul>
          </section>
        )}
        <section className="card">
          <header className="card-head">
            <h2>Practise</h2>
          </header>
          <div className="card-body stack">
            {m.activities.map((a) => (
              <div key={a.id} className="stack-sm">
                <strong>{a.name}</strong>
                <span className="muted">{a.description}</span>
                <div className="row">
                  {[1, 2, 3].map((level) => {
                    const p = m.progress.find((x) => x.activity === a.id && x.level === level);
                    return (
                      <PracticeButton
                        key={level}
                        body={{ activity: a.id, level }}
                        label={`Level ${level}${p?.best !== null && p ? ` · best ${p.best}/${p.total}` : ''}`}
                        secondary
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (!can(session, 'assessments:read'))
    return <p className="empty-state card">Early literacy is for students and their teachers.</p>;
  const [given, classes, catalog] = await Promise.all([
    apiGet<Given[]>('/literacy/assignments').then((r) => r ?? []),
    apiClasses().then((r) => r ?? []),
    apiGet<{ id: string; name: string }[]>('/literacy/catalog').then((r) => r ?? []),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Early literacy"
        sub="Give letters, phonics, reading and number activities to a class. Each go is marked for you."
      />
      {can(session, 'assessments:manage') && <AssignForm activities={catalog} classes={classes} />}
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Activity</th>
                <th>Level</th>
                <th>Due</th>
                <th>Finished</th>
              </tr>
            </thead>
            <tbody>
              {given.length === 0 && (
                <tr>
                  <td colSpan={4} className="muted">
                    Nothing assigned yet.
                  </td>
                </tr>
              )}
              {given.map((a) => (
                <tr key={a.id}>
                  <td>
                    <Link href={`/literacy/review/${a.id}`}>{name(catalog, a.activity)}</Link>
                  </td>
                  <td>{a.level}</td>
                  <td>{a.dueOn ?? '—'}</td>
                  <td>
                    <Pill tone={a.done === a.students ? 'ok' : 'warn'}>
                      {a.done} of {a.students}
                    </Pill>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
