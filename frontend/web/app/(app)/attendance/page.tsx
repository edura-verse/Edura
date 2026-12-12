import Link from 'next/link';
import { groupBy } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { Bar } from './bar';
import type { Row } from './shared';

export const metadata = { title: 'Attendance' };

interface Course {
  id: string;
  name: string;
  teacherName: string | null;
  className: string | null;
  sectionName: string | null;
  students: number;
}

const classOf = (c: Course) =>
  c.className ? [c.className, c.sectionName].filter(Boolean).join(' · ') : 'No class';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The classes taking one course: each row opens that class's register for the course. */
function ClassLinks({ rows }: { rows: Course[] }) {
  return (
    <ul className="class-links">
      {rows.map((c) => (
        <li key={c.id}>
          <Link href={`/attendance/${c.id}`}>
            <span>
              <strong>
                {c.name} · {classOf(c)}
              </strong>
              <small>
                {c.teacherName ?? 'No teacher yet'} · {plural(c.students, 'student')}
              </small>
            </span>
            <span className="badge go">Take attendance</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  const session = await requireSession();
  if (!can(session, 'attendance:read')) {
    if (!isFamily(session))
      return <p className="empty-state">You do not have access to attendance.</p>;
    const rows = (await apiGet<Row[]>('/me/attendance')) ?? [];
    return (
      <div className="stack">
        <div className="page-head">
          <h1>Attendance</h1>
          <p>How regularly you attend each course.</p>
        </div>
        {rows.length === 0 && (
          <p className="empty-state card">No attendance has been recorded yet.</p>
        )}
        {groupBy(rows, (r) => r.name).map(([student, list]) => (
          <section key={student} className="stack-sm">
            <h2>{student}</h2>
            <ul className="tiles">
              {list.map((r) => (
                <li key={r.courseId} className="tile">
                  <span className="stat-icon green">
                    <Icon name="attendance" />
                  </span>
                  <div>
                    <h3>{r.course}</h3>
                    <Bar percent={r.percent} />
                    <p>
                      {r.present} present · {r.late} late · {r.absent} absent · {r.leave} leave
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  const courses = (await apiGet<Course[]>('/courses')) ?? [];
  const view = (await searchParams).view === 'list' ? 'list' : 'cards';
  // One entry per course name ("Art and Drawing" once); inside, a row per class that takes it.
  const groups = groupBy(
    [...courses].sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        classOf(a).localeCompare(classOf(b), undefined, { numeric: true }),
    ),
    (c) => c.name.trim().replace(/\s+/g, ' ').toLowerCase(),
  );
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Subject attendance</h1>
          <p>Choose a course, then the class, to take its attendance or see how it is going.</p>
        </div>
        <nav className="seg" aria-label="View">
          <Link href="?view=cards" aria-current={view === 'cards' ? 'page' : undefined}>
            Cards
          </Link>
          <Link href="?view=list" aria-current={view === 'list' ? 'page' : undefined}>
            List
          </Link>
        </nav>
      </div>
      {groups.length === 0 ? (
        <p className="empty-state card">No courses yet. Attendance is taken per course.</p>
      ) : view === 'list' ? (
        <div className="course-groups">
          {groups.map(([key, rows]) => (
            <details key={key} className="course-group card">
              <summary>
                <span className="cg-name">
                  <Icon name="chevron" size={16} />
                  <strong>{rows[0]?.name}</strong>
                </span>
                <span className="muted">
                  {plural(rows.length, 'class', 'classes')} ·{' '}
                  {plural(
                    rows.reduce((n, c) => n + c.students, 0),
                    'student',
                  )}
                </span>
              </summary>
              <ClassLinks rows={rows} />
            </details>
          ))}
        </div>
      ) : (
        <ul className="course-cards">
          {groups.map(([key, rows]) => (
            <li key={key}>
              <details className="course-card card">
                <summary>
                  <span className="stat-icon green">
                    <Icon name="attendance" />
                  </span>
                  <div>
                    <h3>{rows[0]?.name}</h3>
                    <ul className="cc-classes">
                      {rows.map((c) => (
                        <li key={c.id}>{classOf(c)}</li>
                      ))}
                    </ul>
                  </div>
                  <Icon name="chevron" size={16} />
                </summary>
                <ClassLinks rows={rows} />
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
