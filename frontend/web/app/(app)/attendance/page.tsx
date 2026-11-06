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
  students: number;
}
export default async function AttendancePage() {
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
  return (
    <div className="stack">
      <div className="page-head">
        <h1>Attendance</h1>
        <p>Choose a course to take today’s attendance or see how it is going.</p>
      </div>
      {courses.length === 0 ? (
        <p className="empty-state card">No courses yet. Attendance is taken per course.</p>
      ) : (
        <ul className="tiles">
          {courses.map((c) => (
            <li key={c.id} className="tile open">
              <Link className="tile-link" href={`/attendance/${c.id}`}>
                <span className="stat-icon green">
                  <Icon name="attendance" />
                </span>
                <div>
                  <h3>{c.name}</h3>
                  <p>
                    {c.students} student{c.students === 1 ? '' : 's'}
                  </p>
                </div>
                <span className="badge go">Open</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
