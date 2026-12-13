import Link from 'next/link';
import { todayPk } from '../../../../lib/format';
import { hintProps } from '../../../../lib/hints';
import { apiGet, can, requireSession } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { Sheet } from '../../attendance/[courseId]/sheet';
import { PageHead, Pill, pickYear, Table, type Year, YearPicker } from '../../ui';
import { RegisterPicker } from './register-picker';
import { ClassSheet } from './sheet';

export const metadata = { title: 'Attendance' };

interface Cls {
  id: string;
  name: string;
  sectionName: string | null;
  classTeacherUserId: string | null;
}
type Sp = {
  classId?: string;
  courseId?: string;
  date?: string;
  from?: string;
  to?: string;
  year?: string;
};

export default async function AttendancePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const s = await requireSession();
  if (!can(s, 'attendance:read')) {
    const mine =
      (await apiGet<
        {
          studentUserId: string;
          studentName: string;
          present: number;
          absent: number;
          late: number;
          leave: number;
          percent: number | null;
        }[]
      >('/me/class-attendance')) ?? [];
    return (
      <div className="stack">
        <PageHead title="Attendance" sub="Daily class attendance." />
        {mine.length === 0 && (
          <p className="empty-state card">No attendance has been recorded yet.</p>
        )}
        <Table
          rows={mine}
          id={(m) => m.studentUserId}
          empty=""
          cols={[
            { h: 'Student', r: (m) => m.studentName },
            { h: 'Present', r: (m) => m.present },
            { h: 'Late', r: (m) => m.late },
            { h: 'Absent', r: (m) => m.absent },
            { h: 'Leave', r: (m) => m.leave },
            {
              h: 'Attendance',
              r: (m) =>
                m.percent === null ? (
                  '—'
                ) : (
                  <Pill tone={m.percent >= 75 ? 'ok' : 'warn'}>{m.percent}%</Pill>
                ),
            },
          ]}
        />
      </div>
    );
  }
  const sp = await searchParams;
  const admin = can(s, 'academics:manage');
  const date = sp.date ?? todayPk();
  const years = (await apiGet<Year[]>('/academics/sessions')) ?? [];
  const year = pickYear(years, sp.year);
  const all =
    (await apiGet<Cls[]>(`/academics/classes${year ? `?sessionId=${year.id}` : ''}`)) ?? [];
  // Courses that can be picked: every class course for administrators, a teacher's own otherwise.
  const courses = (
    (await apiGet<
      { id: string; name: string; classId: string | null; teacherUserId: string | null }[]
    >('/courses')) ?? []
  )
    .filter((c) => c.classId && (admin || c.teacherUserId === s.userId))
    .map((c) => ({ id: c.id, name: c.name, classId: c.classId as string }));
  // A teacher's classes: the one they are class teacher of and every class they teach a course in.
  const taught = new Set(courses.map((c) => c.classId));
  const classes = admin
    ? all
    : all.filter((c) => c.classTeacherUserId === s.userId || taught.has(c.id));
  const label = (c: Cls) => (c.sectionName ? `${c.name} · ${c.sectionName}` : c.name);
  // A course picked: that lesson's register (per course) instead of the class's daily one.
  const course = sp.classId && sp.courseId ? courses.find((c) => c.id === sp.courseId) : undefined;
  const courseSheet = course
    ? await apiGet<{
        dailyRegister: 'classTeacher' | 'firstLesson' | null;
        students: { studentUserId: string; name: string; status: string | null }[];
      }>(`/attendance/sheet?courseId=${course.id}&date=${date}`)
    : null;
  const sheet =
    sp.classId && !course
      ? await apiGet<{
          finalized: boolean;
          students: {
            studentUserId: string;
            name: string;
            rollNo: string | null;
            status: 'present' | 'absent' | 'late' | 'leave' | null;
          }[];
        }>(`/class-attendance/sheet?classId=${sp.classId}&date=${date}`)
      : null;
  const month = date.slice(0, 7);
  // The real last day of the month: "-31" is not a date in February, April, June, September or November.
  const lastDay = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
  ).getUTCDate();
  const report =
    sp.classId && !course
      ? ((await apiGet<
          {
            studentUserId: string;
            name: string;
            present: number;
            absent: number;
            late: number;
            leave: number;
            percent: number | null;
          }[]
        >(
          `/class-attendance/report?classId=${sp.classId}&from=${month}-01&to=${month}-${String(lastDay).padStart(2, '0')}`,
        )) ?? [])
      : [];
  return (
    <div className="stack">
      <PageHead
        title="Attendance"
        sub={
          admin
            ? 'Take or correct daily attendance for any class.'
            : 'Take daily attendance for the classes you teach.'
        }
      />
      <YearPicker years={years} value={year?.id} />
      {classes.length === 0 && (
        <p className="empty-state card">
          {admin
            ? 'Create a class and add students first.'
            : 'You do not teach any class yet: no class has you as its class teacher or as the teacher of one of its courses.'}
        </p>
      )}
      <form method="get" className="inline-form form card card-body">
        {year && <input type="hidden" name="year" value={year.id} />}
        <RegisterPicker
          classes={classes.map((c) => ({ id: c.id, label: label(c) }))}
          courses={courses}
          classId={sp.classId}
          courseId={course?.id}
        />
        <label>
          Date
          <DateInput name="date" defaultValue={date} max={todayPk()} />
        </label>
        <button className="btn" type="submit" {...hintProps('attendance.class.open')}>
          Open register
        </button>
      </form>
      {course && courseSheet && (
        <div className="stack-sm">
          <div className="tt-head">
            <p className="eyebrow">
              Course register · {label(all.find((c) => c.id === course.classId) as Cls)}
            </p>
            <h2>{course.name}</h2>
          </div>
          <Sheet
            key={`${course.id}-${date}`}
            courseId={course.id}
            date={date}
            today={todayPk()}
            students={courseSheet.students}
            canMark={can(s, 'attendance:mark')}
            dailyRegister={courseSheet.dailyRegister}
            datePicker={false}
          />
          <p>
            <Link href={`/attendance/${course.id}`}>See {course.name}’s overall attendance</Link>
          </p>
        </div>
      )}
      {sheet &&
        (sheet.students.length === 0 ? (
          <p className="empty-state card">
            No students are enrolled in this class for the current session.
          </p>
        ) : (
          <ClassSheet
            key={`${sp.classId}-${date}`}
            classId={sp.classId as string}
            date={date}
            rows={sheet.students}
            finalized={sheet.finalized}
            admin={admin}
          />
        ))}
      {sp.classId && report.length > 0 && (
        <>
          <h2>Monthly summary ({month})</h2>
          <Table
            rows={report}
            id={(r) => r.studentUserId}
            empty=""
            cols={[
              { h: 'Student', r: (r) => r.name },
              { h: 'Present', r: (r) => r.present },
              { h: 'Late', r: (r) => r.late },
              { h: 'Absent', r: (r) => r.absent },
              { h: 'Leave', r: (r) => r.leave },
              { h: '%', r: (r) => (r.percent === null ? '—' : `${r.percent}%`) },
            ]}
          />
        </>
      )}
    </div>
  );
}
