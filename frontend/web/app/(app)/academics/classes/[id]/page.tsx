import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { Card, opts, PageHead, Table } from '../../../ui';

export const metadata = { title: 'Class' };

interface Detail {
  id: string;
  name: string;
  sectionName: string;
  capacity: number | null;
  classTeacherUserId: string | null;
  classTeacherName: string | null;
  students: { userId: string; name: string; rollNo: string | null; username: string | null }[];
  subjects: {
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
  const [subjects, staff, free] = manage
    ? await Promise.all([
        apiGet<{ id: string; name: string }[]>('/academics/subjects'),
        apiGet<{ userId: string; name: string; role: string }[]>('/people/staff'),
        apiGet<{ userId: string; name: string }[]>('/academics/unassigned-students'),
      ])
    : [null, null, null];
  const teachers = (staff ?? []).filter((x) => x.role === 'teacher' || x.role === 'owner');
  return (
    <div className="stack">
      <PageHead
        title={c.name}
        sub={`${c.sectionName} · ${c.students.length} student${c.students.length === 1 ? '' : 's'}${c.capacity ? ` of ${c.capacity}` : ''} · Class teacher: ${c.classTeacherName ?? 'not assigned'}`}
        actions={
          <Link className="btn secondary" href="/academics/classes">
            Back
          </Link>
        }
      />
      <h2>Students</h2>
      <Table
        rows={c.students}
        id={(x) => x.userId}
        empty="No students in this class for the current session."
        cols={[
          { h: 'Roll no.', r: (x) => x.rollNo ?? '—' },
          { h: 'Name', r: (x) => x.name },
          { h: 'Username', r: (x) => x.username ?? '—' },
          ...(manage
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
      <h2>Subjects and teachers</h2>
      <Table
        rows={c.subjects}
        id={(x) => x.subjectId}
        empty="No subjects assigned to this class yet."
        cols={[
          { h: 'Subject', r: (x) => `${x.name}${x.code ? ` (${x.code})` : ''}` },
          { h: 'Teacher', r: (x) => x.teacherName ?? <span className="muted">Not assigned</span> },
          ...(manage
            ? [
                {
                  h: '',
                  right: true,
                  r: (x: Detail['subjects'][number]) => (
                    <ActionButton
                      label="Remove"
                      tone="danger"
                      method="DELETE"
                      endpoint={`/academics/classes/${c.id}/subjects/${x.subjectId}`}
                    />
                  ),
                },
              ]
            : []),
        ]}
      />
      {manage && (
        <div className="grid-2">
          <Card title="Assign a subject">
            <DataForm
              inline
              method="PUT"
              endpoint={`/academics/classes/${c.id}/subjects/{subjectId}`}
              submit="Assign"
              fields={[
                {
                  name: 'subjectId',
                  label: 'Subject',
                  type: 'select',
                  required: true,
                  options: opts(
                    subjects ?? [],
                    (x) => x.id,
                    (x) => x.name,
                  ),
                },
                {
                  name: 'teacherUserId',
                  label: 'Teacher',
                  type: 'select',
                  options: opts(
                    teachers,
                    (t) => t.userId,
                    (t) => t.name,
                  ),
                },
              ]}
            />
          </Card>
          <Card title="Class details">
            <DataForm
              inline
              method="PATCH"
              endpoint={`/academics/classes/${c.id}`}
              submit="Save"
              fields={[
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
          <Card title="Add students to this class">
            {(free ?? []).length === 0 ? (
              <p className="empty">Every active student already has a class this session.</p>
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
          </Card>
        </div>
      )}
    </div>
  );
}
