import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { Icon } from '../../../icons';
import { Person } from '../../people-ui';
import { AddStudents } from './add-students';

export const metadata = { title: 'Course' };

interface Detail {
  id: string;
  name: string;
  code: string | null;
  teacherName: string | null;
  students: { userId: string; name: string; username: string | null }[];
}
interface Candidate {
  userId: string;
  name: string;
  username: string | null;
}

export default async function CoursePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('courses:read');
  const { id } = await params;
  const course = await apiGet<Detail>(`/courses/${id}`);
  if (!course) notFound();
  const canManage = can(session, 'courses:manage');
  const available = canManage
    ? ((await apiGet<Candidate[]>(`/courses/${id}/available-students`)) ?? [])
    : [];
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
          {can(session, 'assessments:manage') && (
            <Link className="btn secondary" href={`/assessments/new?course=${id}`}>
              <Icon name="assessments" size={18} />
              New assessment
            </Link>
          )}
        </div>
      </div>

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
    </div>
  );
}
