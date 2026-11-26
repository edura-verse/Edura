import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { Icon } from '../../../icons';
import { DataForm } from '../../kit';
import { Person } from '../../people-ui';
import { opts } from '../../ui';
import { AddStudents } from './add-students';
import { RosterTools } from './roster-tools';

export const metadata = { title: 'Course' };

interface Detail {
  id: string;
  name: string;
  code: string | null;
  teacherName: string | null;
  classId: string | null;
  className: string | null;
  students: { userId: string; name: string; username: string | null }[];
}
interface Candidate {
  userId: string;
  name: string;
  username: string | null;
  classId: string | null;
  className: string | null;
  sectionName: string | null;
  gender: string | null;
  inCourse: boolean;
}

export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('courses:read');
  const { id } = await params;
  const course = await apiGet<Detail>(`/courses/${id}`);
  if (!course) notFound();
  const canManage = can(session, 'courses:manage');
  const [available, classes] = canManage
    ? await Promise.all([
        apiGet<Candidate[]>(`/courses/${id}/available-students`).then((r) => r ?? []),
        apiGet<{ id: string; name: string; sectionName: string }[]>('/academics/classes'),
      ])
    : [[], null];
  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <p>
            <Link href="/courses">← All courses</Link>
          </p>
          <h1>{course.name}</h1>
          <p>
            {course.code ? `${course.code} · ` : ''}
            {course.className ? `${course.className} · ` : 'No class · '}
            {course.teacherName ? `Taught by ${course.teacherName}` : 'No teacher assigned'}
          </p>
        </div>
        <div className="row">
          {can(session, 'attendance:read') && (
            <Link className="btn secondary" href={`/attendance/${id}`}>
              <Icon name="attendance" size={18} />
              Attendance
            </Link>
          )}
          <Link className="btn secondary" href={`/courses/${id}/content`}>
            <Icon name="book" size={18} />
            Course content
          </Link>
          {can(session, 'games:manage') && (
            <Link className="btn secondary" href={`/courses/${id}/games`}>
              <Icon name="book" size={18} />
              Games
            </Link>
          )}
          {can(session, 'assessments:manage') && (
            <Link className="btn secondary" href={`/assessments/new?course=${id}`}>
              <Icon name="assessments" size={18} />
              New assessment
            </Link>
          )}
        </div>
      </div>

      {canManage && (
        <section className="card">
          <header>
            <h2>{course.classId ? 'Class' : 'Which class is this course for?'}</h2>
          </header>
          <div className="card-body">
            <DataForm
              inline
              method="PATCH"
              endpoint={`/courses/${id}`}
              submit={course.classId ? 'Move' : 'Save'}
              reset={false}
              fields={[
                {
                  name: 'classId',
                  label: 'Class',
                  type: 'select',
                  required: true,
                  defaultValue: course.classId ?? '',
                  options: opts(
                    classes ?? [],
                    (c) => c.id,
                    (c) => `${c.name} · ${c.sectionName}`,
                  ),
                },
              ]}
            />
          </div>
        </section>
      )}

      <section className="card">
        <header>
          <h2>Students ({course.students.length})</h2>
        </header>
        {course.students.length === 0 ? (
          <p className="empty-state">No students in this course yet.</p>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <tbody>
                {course.students.map((s) => (
                  <tr key={s.userId}>
                    <td>
                      <Person name={s.name} sub={s.username ? `@${s.username}` : null} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canManage && <AddStudents courseId={id} candidates={available} />}
      {can(session, 'assessments:read') && <RosterTools students={course.students} />}
    </div>
  );
}
