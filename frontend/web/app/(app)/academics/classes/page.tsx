import Link from 'next/link';
import { apiGet, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { opts, PageHead, Pill, Table, type Year, yearLabel } from '../../ui';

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

export default async function ClassesPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const s = await requirePermission('academics:read');
  const manage = s.permissions.includes('academics:manage');
  const years = (await apiGet<Year[]>('/academics/sessions')) ?? [];
  const asked = (await searchParams).year;
  const year = years.find((y) => y.id === asked) ?? years.find((y) => y.isCurrent) ?? years[0];
  const q = year ? `?sessionId=${year.id}` : '';
  const [classes, sections, staff] = await Promise.all([
    apiGet<Cls[]>(`/academics/classes${q}`),
    apiGet<{ id: string; name: string; classes: number }[]>(`/academics/sections${q}`),
    manage ? apiGet<Staff[]>('/people/staff') : Promise.resolve(null),
  ]);
  const others = years.filter((y) => y.id !== year?.id);
  const teachers = (staff ?? []).filter((x) => x.role === 'teacher' || x.role === 'owner');
  return (
    <div className="stack">
      <PageHead
        title="Classes & Year Groups"
        sub="Sections (Nursery, Primary, Secondary...), their classes, capacity and class teachers, for each academic year."
      />
      {years.length === 0 ? (
        <p className="notice">
          Create an academic year first under{' '}
          <Link href="/academics/periods">Academic Periods</Link>. Sections and classes are made for
          a year, so next year can start from a copy.
        </p>
      ) : (
        <form method="get" className="inline-form form card card-body year-bar">
          <label>
            Academic year
            <select name="year" defaultValue={year?.id}>
              {years.map((y) => (
                <option key={y.id} value={y.id}>
                  {yearLabel(y, years)}
                  {y.isCurrent ? ' (current)' : ''}
                </option>
              ))}
            </select>
          </label>
          <button className="btn secondary" type="submit">
            Show
          </button>
          {year && !year.isCurrent && (
            <span className="muted">
              Viewing {year.name}. Open a class to see who was in it and how they did.
            </span>
          )}
        </form>
      )}
      <Table
        rows={classes ?? []}
        id={(c) => c.id}
        empty={
          year
            ? `No classes in ${year.name} yet. Copy them from another year, or add a section, then a class.`
            : 'No classes yet. Add a section, then a class.'
        }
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
      {manage && year && others.length > 0 && (
        <section className="card card-body stack-sm">
          <h2>Copy from another year</h2>
          <p className="muted">
            Brings that year's sections, class names, capacity and each class's subjects into{' '}
            {year.name}. Students are never copied: move them with{' '}
            <Link href="/academics/promotions">Promotions</Link>. Classes already in {year.name} are
            left as they are.
          </p>
          <DataForm
            endpoint={`/academics/sessions/${year.id}/copy-structure`}
            submit={`Copy into ${year.name}`}
            done="Copied. The classes and subjects are ready for this year."
            fields={[
              {
                name: 'fromSessionId',
                label: 'Copy from',
                type: 'select',
                required: true,
                options: opts(
                  others,
                  (y) => y.id,
                  (y) => yearLabel(y, years),
                ),
              },
              {
                name: 'includeTeachers',
                label: 'Also copy class teachers and subject teachers',
                type: 'checkbox',
              },
            ]}
          />
        </section>
      )}
      {manage && (
        <div className="grid-2">
          <div className="stack-sm">
            <h2>Add a section{year ? ` to ${year.name}` : ''}</h2>
            <DataForm
              endpoint="/academics/sections"
              extra={year ? { sessionId: year.id } : undefined}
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
            <h2>Add a class{year ? ` to ${year.name}` : ''}</h2>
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
