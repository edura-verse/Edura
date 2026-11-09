import Link from 'next/link';
import { groupBy } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { campusLabel } from '../ui';

export const metadata = { title: 'Courses' };

interface Course {
  id: string;
  name: string;
  code: string | null;
  teacherName: string | null;
  className: string | null;
  students: number;
  campusId?: string | null;
}
interface MyCourse {
  studentUserId: string;
  studentName: string;
  id: string;
  name: string;
  code: string | null;
  teacherName: string | null;
}

export default async function CoursesPage() {
  const session = await requireSession();
  if (!can(session, 'courses:read')) {
    if (!isFamily(session))
      return <p className="empty-state">You do not have access to courses.</p>;
    const mine = (await apiGet<MyCourse[]>('/me/courses')) ?? [];
    return (
      <div className="stack">
        <div className="page-head">
          <h1>Courses</h1>
          <p>The courses you are enrolled in.</p>
        </div>
        {mine.length === 0 && <p className="empty-state card">No courses yet.</p>}
        {groupBy(mine, (c) => c.studentName).map(([student, rows]) => (
          <section key={student} className="stack-sm">
            <h2>{student}</h2>
            <ul className="tiles">
              {rows.map((c) => (
                <li key={c.id} className="tile">
                  <span className="stat-icon blue">
                    <Icon name="courses" />
                  </span>
                  <div>
                    <h3>{c.name}</h3>
                    <p>
                      {c.teacherName ? `Taught by ${c.teacherName}` : 'Teacher not assigned yet'}
                    </p>
                  </div>
                  {c.code && <span className="badge">{c.code}</span>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  const courses = (await apiGet<Course[]>('/courses')) ?? [];
  const canManage = can(session, 'courses:manage');
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Courses</h1>
          <p>{canManage ? 'Every course in your institution.' : 'The courses you teach.'}</p>
        </div>
        {canManage && (
          <Link className="btn" href="/courses/new">
            <Icon name="plus" size={18} />
            New course
          </Link>
        )}
      </div>
      {courses.length === 0 ? (
        <p className="empty-state card">
          {canManage
            ? 'No courses yet. Create the first one.'
            : 'No courses are assigned to you yet.'}
        </p>
      ) : (
        <ul className="tiles">
          {courses.map((c) => (
            <li key={c.id} className="tile open">
              <Link className="tile-link" href={`/courses/${c.id}`}>
                <span className="stat-icon blue">
                  <Icon name="courses" />
                </span>
                <div>
                  <h3>{c.name}</h3>
                  <p>
                    {c.className ?? 'No class'} · {c.teacherName ?? 'No teacher yet'} · {c.students}{' '}
                    student
                    {c.students === 1 ? '' : 's'}
                    {session.campuses.length > 1 &&
                      ` · ${campusLabel(c.campusId, session.campuses)}`}
                  </p>
                </div>
                {c.code && <span className="badge">{c.code}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
