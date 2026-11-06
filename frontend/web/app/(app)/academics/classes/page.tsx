import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { opts, PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Classes & Year Groups' };

interface Cls {
  id: string;
  name: string;
  sectionName: string;
  capacity: number | null;
  classTeacherName: string | null;
  students: number;
  subjects: number;
}
interface Staff {
  userId: string;
  name: string;
  role: string;
}

export default async function ClassesPage() {
  const s = await requirePermission('academics:read');
  const manage = s.permissions.includes('academics:manage');
  const [classes, sections, staff] = await Promise.all([
    apiGet<Cls[]>('/academics/classes'),
    apiGet<{ id: string; name: string; classes: number }[]>('/academics/sections'),
    manage ? apiGet<Staff[]>('/people/staff') : Promise.resolve(null),
  ]);
  const teachers = (staff ?? []).filter((x) => x.role === 'teacher' || x.role === 'owner');
  return (
    <div className="stack">
      <PageHead
        title="Classes & Year Groups"
        sub="Sections (Nursery, Primary, Secondary...), their classes, capacity and class teachers."
      />
      <Table
        rows={classes ?? []}
        id={(c) => c.id}
        empty="No classes yet. Add a section, then a class."
        cols={[
          { h: 'Class', r: (c) => <Link href={`/academics/classes/${c.id}`}>{c.name}</Link> },
          { h: 'Section', r: (c) => c.sectionName },
          {
            h: 'Class teacher',
            r: (c) => c.classTeacherName ?? <span className="muted">Not assigned</span>,
          },
          {
            h: 'Students',
            r: (c) =>
              c.capacity ? (
                <Pill tone={c.students >= c.capacity ? 'warn' : undefined}>
                  {c.students} / {c.capacity}
                </Pill>
              ) : (
                c.students
              ),
          },
          { h: 'Subjects', r: (c) => c.subjects },
        ]}
      />
      {manage && (
        <div className="grid-2">
          <div className="stack-sm">
            <h2>Add a section</h2>
            <DataForm
              endpoint="/academics/sections"
              submit="Add section"
              fields={[
                {
                  name: 'name',
                  label: 'Section name',
                  required: true,
                  placeholder: 'e.g. Primary',
                  maxLength: 100,
                },
              ]}
            />
            <p className="muted">
              Existing:{' '}
              {(sections ?? []).map((x) => `${x.name} (${x.classes})`).join(', ') || 'none'}
            </p>
          </div>
          <div className="stack-sm">
            <h2>Add a class</h2>
            <DataForm
              endpoint="/academics/classes"
              submit="Add class"
              fields={[
                {
                  name: 'sectionId',
                  label: 'Section',
                  type: 'select',
                  required: true,
                  options: opts(
                    sections ?? [],
                    (x) => x.id,
                    (x) => x.name,
                  ),
                },
                {
                  name: 'name',
                  label: 'Class name',
                  required: true,
                  placeholder: 'e.g. Class 5-A',
                  maxLength: 100,
                },
                { name: 'capacity', label: 'Capacity', type: 'number', min: 1, max: 500 },
                {
                  name: 'classTeacherUserId',
                  label: 'Class teacher',
                  type: 'select',
                  options: opts(
                    teachers,
                    (t) => t.userId,
                    (t) => t.name,
                  ),
                },
              ]}
            />
          </div>
        </div>
      )}
    </div>
  );
}
