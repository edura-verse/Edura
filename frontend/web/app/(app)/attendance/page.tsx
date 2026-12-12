import Link from 'next/link';
import { groupBy } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { campusLabel } from '../ui';
import { Bar } from './bar';
import { CourseTiles } from './course-tiles';
import type { Row } from './shared';

export const metadata = { title: 'Attendance' };

interface Course {
  id: string;
  name: string;
  className: string | null;
  sectionName: string | null;
  teacherName: string | null;
  students: number;
  campusId: string | null;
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
      {courses.length === 0 ? (
        <p className="empty-state card">No courses yet. Attendance is taken per course.</p>
      ) : (
        <CourseTiles
          view={view}
          courses={courses.map((c) => ({
            ...c,
            campus: session.campuses.length > 1 ? campusLabel(c.campusId, session.campuses) : null,
          }))}
        />
      )}
    </div>
  );
}
