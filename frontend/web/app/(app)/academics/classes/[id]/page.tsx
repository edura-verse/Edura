import Link from 'next/link';
import { notFound } from 'next/navigation';
import { levelOptions } from '../../../../../lib/class-levels';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { Card, opts, PageHead, Pill, SideCard, Table } from '../../../ui';
import { RollNoEdit } from './roll-no-edit';

export const metadata = { title: 'Class' };

interface Detail {
  id: string;
  name: string;
  sectionName: string;
  level: number | null;
  capacity: number | null;
  classTeacherUserId: string | null;
  classTeacherName: string | null;
  sessionId: string | null;
  sessionName: string | null;
  isCurrentYear: boolean;
  students: {
    userId: string;
    name: string;
    rollNo: string | null;
    username: string | null;
    status: 'enrolled' | 'completed' | 'transferred_out';
    archived: boolean;
    attendancePercent: number | null;
    averagePercent: number | null;
  }[];
  courses: {
    courseId: string | null;
    subjectId: string;
    name: string;
    code: string | null;
    teacherUserId: string | null;
    teacherName: string | null;
  }[];
}

export default async function ClassPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const s = await requirePermission('academics:read');
  const manage = s.permissions.includes('academics:manage');
  const c = await apiGet<Detail>(`/academics/classes/${id}`);
  if (!c) notFound();
  const canAddCourse = s.permissions.includes('courses:manage');
  const [staff, free] = manage
    ? await Promise.all([
        apiGet<{ userId: string; name: string; role: string; isTeacher: boolean }[]>(
          '/people/staff',
        ),
        apiGet<{ userId: string; name: string }[]>(
          `/academics/unassigned-students${c.sessionId ? `?sessionId=${c.sessionId}` : ''}`,
        ),
      ])
    : [null, null];
  const teachers = (staff ?? []).filter((x) => x.isTeacher || x.role === 'owner');
  // Archived students stay listed (a class keeps its history) but do not count as being in it.
  const inClass = c.students.filter((x) => x.status === 'enrolled' && !x.archived).length;
  const pct = (n: number | null) => (n === null ? '—' : `${n}%`);
  const STATUS = {
    enrolled: { t: 'In class', tone: 'ok' },
    completed: { t: 'Moved on', tone: undefined },
    transferred_out: { t: 'Left', tone: 'warn' },
  } as const;
  return (
    <div className="stack">
      <PageHead
        title={c.name}
        sub={`${c.sessionName ? `${c.sessionName} · ` : ''}${c.sectionName} · ${inClass} student${inClass === 1 ? '' : 's'}${c.capacity ? ` of ${c.capacity}` : ''} · Class teacher: ${c.classTeacherName ?? 'not assigned'}`}
        actions={
          <span className="row">
            {manage && c.sessionId && inClass > 0 && (
              <Link
                className="btn"
                href={`/academics/promotions?from=${c.sessionId}&classId=${c.id}`}
              >
                Promote students
              </Link>
            )}
            <Link
              className="btn secondary"
              href={`/academics/classes${c.sessionId ? `?year=${c.sessionId}` : ''}`}
            >
              Back
            </Link>
          </span>
        }
      />
      {!c.isCurrentYear && (
        <p className="notice">
          This class is from {c.sessionName ?? 'an earlier year'}. It lists everyone who was in it,
          with their attendance and average result for the year.
        </p>
      )}
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Students"
          unit={['student', 'students']}
          rows={c.students}
          id={(x) => x.userId}
          empty="No students in this class for its academic year."
          cols={[
            {
              h: 'Roll no.',
              r: (x) =>
                manage && c.isCurrentYear && x.status === 'enrolled' && !x.archived ? (
                  <RollNoEdit classId={c.id} userId={x.userId} value={x.rollNo} name={x.name} />
                ) : (
                  (x.rollNo ?? '—')
                ),
            },
            { h: 'Name', r: (x) => <Link href={`/students/${x.userId}`}>{x.name}</Link> },
            { h: 'Username', r: (x) => x.username ?? '—' },
            {
              h: 'Status',
              r: (x) =>
                x.archived ? (
                  <Pill tone="warn">Archived</Pill>
                ) : (
                  <Pill tone={STATUS[x.status].tone}>{STATUS[x.status].t}</Pill>
                ),
            },
            { h: 'Attendance', r: (x) => pct(x.attendancePercent) },
            { h: 'Average result', r: (x) => pct(x.averagePercent) },
            ...(manage && c.isCurrentYear
              ? [
                  {
                    h: '',
                    right: true,
                    r: (x: Detail['students'][number]) => (
                      <ActionButton
                        label="Remove"
                        tone="danger"
                        method="DELETE"
                        endpoint={`/academics/classes/${c.id}/students/${x.userId}`}
                        confirm={`Remove ${x.name} from ${c.name}?`}
                      />
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard icon="students" title="Add students" sub="To this class">
              {(free ?? []).length === 0 ? (
                <p className="empty">Every active student already has a class this year.</p>
              ) : (
                <DataForm
                  endpoint={`/academics/classes/${c.id}/students`}
                  submit="Add selected"
                  fields={[
                    {
                      name: 'studentUserIds',
                      label: 'Students without a class',
                      type: 'checks',
                      options: opts(
                        free ?? [],
                        (x) => x.userId,
                        (x) => x.name,
                      ),
                    },
                  ]}
                />
              )}
            </SideCard>
          </div>
        )}
      </div>
      <div className={canAddCourse && c.isCurrentYear ? 'page-split' : undefined}>
        <Table
          title="Courses and teachers"
          unit={['course', 'courses']}
          rows={c.courses}
          id={(x) => x.subjectId}
          empty="No courses for this class yet."
          cols={[
            {
              h: 'Course',
              r: (x) => {
                const label = `${x.name}${x.code ? ` (${x.code})` : ''}`;
                return x.courseId ? <Link href={`/courses/${x.courseId}`}>{label}</Link> : label;
              },
            },
            {
              h: 'Teacher',
              r: (x) => x.teacherName ?? <span className="muted">Not assigned</span>,
            },
          ]}
        />
        {canAddCourse && c.isCurrentYear && (
          <div className="side-stack">
            <SideCard icon="book" title="New course" sub="For this class">
              <p className="muted">
                A course is what is taught to this class, with its teacher. The class is already
                ticked on the form.
              </p>
              <Link className="btn secondary" href={`/courses/new?classId=${c.id}`}>
                New course
              </Link>
            </SideCard>
          </div>
        )}
      </div>
      {manage && (
        <Card title="Class details">
          <DataForm
            inline
            method="PATCH"
            endpoint={`/academics/classes/${c.id}`}
            submit="Save"
            fields={[
              {
                name: 'level',
                label: 'Level',
                type: 'select',
                numeric: true,
                options: levelOptions,
                defaultValue: c.level === null ? '' : String(c.level),
              },
              {
                name: 'capacity',
                label: 'Capacity',
                type: 'number',
                min: 1,
                defaultValue: c.capacity ?? undefined,
              },
              {
                name: 'classTeacherUserId',
                label: 'Class teacher',
                type: 'select',
                defaultValue: c.classTeacherUserId ?? '',
                options: opts(
                  teachers,
                  (t) => t.userId,
                  (t) => t.name,
                ),
              },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
