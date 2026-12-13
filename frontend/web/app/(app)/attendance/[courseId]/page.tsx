import Link from 'next/link';
import { notFound } from 'next/navigation';
import { todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { Person } from '../../people-ui';
import { Bar } from '../bar';
import type { Row } from '../shared';
import { Sheet } from './sheet';

export const metadata = { title: 'Take attendance' };

interface SheetData {
  course: { id: string; name: string };
  date: string;
  dailyRegister: 'classTeacher' | 'firstLesson' | null;
  students: { studentUserId: string; name: string; status: string | null }[];
}

export default async function CourseAttendance({
  params,
  searchParams,
}: {
  params: Promise<{ courseId: string }>;
  searchParams: Promise<{ date?: string }>;
}) {
  const session = await requirePermission('attendance:read');
  const { courseId } = await params;
  const today = todayPk();
  const picked = (await searchParams).date;
  const date = picked && /^\d{4}-\d{2}-\d{2}$/.test(picked) && picked <= today ? picked : today;
  const sheet = await apiGet<SheetData>(`/attendance/sheet?courseId=${courseId}&date=${date}`);
  if (!sheet) notFound();
  const summary = await apiGet<{ students: Row[] }>(`/attendance/summary?courseId=${courseId}`);
  return (
    <div className="stack">
      <div className="page-head">
        <p>
          <Link href="/attendance">← All courses</Link>
        </p>
        <h1>{sheet.course.name}</h1>
        <p>Attendance</p>
      </div>
      <Sheet
        courseId={courseId}
        date={date}
        today={today}
        students={sheet.students}
        canMark={can(session, 'attendance:mark')}
        dailyRegister={sheet.dailyRegister}
      />
      <section className="card">
        <header>
          <h2>Overall attendance</h2>
        </header>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Student</th>
                <th>Days</th>
                <th>Present</th>
                <th>Late</th>
                <th>Absent</th>
                <th>Leave</th>
                <th>Attendance</th>
              </tr>
            </thead>
            <tbody>
              {(summary?.students ?? []).map((r) => (
                <tr key={r.studentUserId}>
                  <td>
                    <Person name={r.name} />
                  </td>
                  <td>{r.total}</td>
                  <td>{r.present}</td>
                  <td>{r.late}</td>
                  <td>{r.absent}</td>
                  <td>{r.leave}</td>
                  <td>
                    <Bar percent={r.percent} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {(summary?.students.length ?? 0) === 0 && (
            <p className="empty-state">No students in this course yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
