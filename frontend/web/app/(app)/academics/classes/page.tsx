import Link from 'next/link';
import { CLASS_LEVELS, levelOptions } from '../../../../lib/class-levels';
import { apiGet, requirePermission } from '../../../../lib/session';
import { Icon } from '../../../icons';
import { ActionButton, DataForm } from '../../kit';
import { ModalButton } from '../../modal-button';
import { campusCol, opts, PageHead, Pill, SideCard, Table, type Year, yearLabel } from '../../ui';
import { AssignTeacher } from './assign-teacher';

export const metadata = { title: 'Classes & Year Groups' };

interface Cls {
  id: string;
  campusId?: string | null;
  name: string;
  sectionName: string;
  level: number | null;
  capacity: number | null;
  classTeacherUserId: string | null;
  classTeacherName: string | null;
  students: number;
  courses: number;
}
interface Staff {
  userId: string;
  name: string;
  role: string;
  isTeacher: boolean;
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
    apiGet<{ id: string; name: string; campusId: string | null; classes: number }[]>(
      `/academics/sections${q}`,
    ),
    manage ? apiGet<Staff[]>('/people/staff') : Promise.resolve(null),
  ]);
  const others = years.filter((y) => y.id !== year?.id);
  const teachers = (staff ?? []).filter((x) => x.isTeacher || x.role === 'owner');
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
        <form method="get" className="card filter-bar">
          <label>
            <Icon name="calendar" size={18} />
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
          <span className="end">
            <Icon name="building" size={16} />
            {s.orgLevel ? 'Whole organization' : (s.campus?.name ?? s.institutionName)}
          </span>
        </form>
      )}
      <div className={manage ? 'page-split' : undefined}>
        <Table
          title="Classes"
          unit={['class', 'classes']}
          rows={classes ?? []}
          id={(c) => c.id}
          empty={
            year
              ? `No classes in ${year.name} yet. Copy them from another year, or add a section, then a class.`
              : 'No classes yet. Add a section, then a class.'
          }
          cols={[
            ...campusCol<Cls>(s.campuses),
            { h: 'Class', r: (c) => <Link href={`/academics/classes/${c.id}`}>{c.name}</Link> },
            { h: 'Section', r: (c) => c.sectionName },
            {
              h: 'Level',
              r: (c) =>
                c.level === null ? (
                  <Pill tone="warn">Not set</Pill>
                ) : (
                  (CLASS_LEVELS[c.level] ?? c.level)
                ),
            },
            {
              h: 'Class teacher',
              r: (c) =>
                manage ? (
                  <AssignTeacher
                    classId={c.id}
                    className={c.name}
                    current={c.classTeacherUserId}
                    teachers={teachers}
                  />
                ) : (
                  (c.classTeacherName ?? <span className="muted">Not assigned</span>)
                ),
            },
            {
              h: 'Students',
              r: (c) =>
                c.capacity ? (
                  <Pill tone={c.students >= c.capacity ? 'warn' : 'ok'}>
                    {c.students} / {c.capacity}
                  </Pill>
                ) : (
                  c.students
                ),
            },
            { h: 'Courses', r: (c) => c.courses },
            ...(manage
              ? [
                  {
                    h: 'Actions',
                    r: (c: Cls) => (
                      <span className="row">
                        <ModalButton
                          label="Edit"
                          title={`Edit ${c.name}`}
                          className="btn small secondary"
                          icon={null}
                        >
                          <DataForm
                            method="PATCH"
                            endpoint={`/academics/classes/${c.id}`}
                            submit="Save changes"
                            fields={[
                              {
                                name: 'sectionId',
                                label: 'Section',
                                type: 'select',
                                required: true,
                                // Only sections of the class's own campus.
                                options: opts(
                                  (sections ?? []).filter(
                                    (x) => !c.campusId || x.campusId === c.campusId,
                                  ),
                                  (x) => x.id,
                                  (x) => x.name,
                                ),
                                defaultValue: (sections ?? []).find(
                                  (x) =>
                                    x.name === c.sectionName &&
                                    (!c.campusId || x.campusId === c.campusId),
                                )?.id,
                              },
                              {
                                name: 'level',
                                label: 'Level',
                                type: 'select',
                                numeric: true,
                                options: levelOptions,
                                defaultValue: c.level === null ? '' : String(c.level),
                              },
                              {
                                name: 'name',
                                label: 'Class name',
                                required: true,
                                maxLength: 100,
                                defaultValue: c.name,
                              },
                              {
                                name: 'capacity',
                                label: 'Capacity',
                                type: 'number',
                                min: 1,
                                max: 500,
                                defaultValue: c.capacity ?? undefined,
                              },
                            ]}
                          />
                        </ModalButton>
                        <ActionButton
                          label="Delete"
                          tone="danger"
                          method="DELETE"
                          endpoint={`/academics/classes/${c.id}`}
                          confirm={`Delete ${c.name} (${c.sectionName})? It has ${c.students} student${c.students === 1 ? '' : 's'} and ${c.courses} course${c.courses === 1 ? '' : 's'}. Only a class that has never been used can be deleted.`}
                        />
                      </span>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {manage && (
          <div className="side-stack">
            <SideCard
              icon="students"
              title="Add a class"
              sub={year ? `Session ${year.name}` : undefined}
            >
              <DataForm
                endpoint="/academics/classes"
                campus="one"
                submit="+ Add class"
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
                    name: 'level',
                    label: 'Level',
                    type: 'select',
                    numeric: true,
                    options: levelOptions,
                    hint: 'Promotion moves students up one level each year. Leave empty for a class outside the PG to Grade 12 ladder.',
                  },
                  {
                    name: 'name',
                    label: 'Class name',
                    placeholder: 'Blank = the level, or e.g. Grade 5 A',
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
            </SideCard>
            <SideCard
              icon="building"
              title="Add a section"
              sub={year ? `Session ${year.name}` : undefined}
            >
              <DataForm
                endpoint="/academics/sections"
                campus="one"
                extra={year ? { sessionId: year.id } : undefined}
                submit="+ Add section"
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
              <p className="side-chips">
                Existing:
                {(sections ?? []).length
                  ? (sections ?? []).map((x) => (
                      <Pill key={x.id}>
                        {x.name} · {x.classes}
                      </Pill>
                    ))
                  : ' none'}
              </p>
            </SideCard>
          </div>
        )}
      </div>
      {manage && year && others.length > 0 && (
        <section className="card card-body stack-sm">
          <h2>Copy from another year</h2>
          <p className="muted">
            Brings that year's sections, class names, capacity and each class's courses into{' '}
            {year.name}. Students are never copied: move them with{' '}
            <Link href="/academics/promotions">Promotions</Link>. Classes already in {year.name} are
            left as they are.
          </p>
          <DataForm
            endpoint={`/academics/sessions/${year.id}/copy-structure`}
            submit={`Copy into ${year.name}`}
            done="Copied. The classes and courses are ready for this year."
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
                label: 'Also copy class teachers and course teachers',
                type: 'checkbox',
              },
            ]}
          />
        </section>
      )}
      {manage && year && s.orgLevel && s.campuses.length > 1 && (
        <section className="card card-body stack-sm">
          <h2>Use this class structure in other campuses</h2>
          <p className="muted">
            Copies one campus's sections, classes, capacity and each class's courses (from{' '}
            {year.name}) into the campuses you tick, in their current year. A campus without a
            current year gets one with the same name and dates. Students and teachers are never
            copied, and classes a campus already has are left as they are.
          </p>
          <DataForm
            endpoint={`/academics/sessions/${year.id}/copy-to-campuses`}
            submit="Copy to these campuses"
            reset={false}
            done="Copied. Those campuses now have the same sections and classes."
            fields={[
              {
                name: 'fromCampusId',
                label: 'Copy the structure of',
                type: 'select',
                required: true,
                options: s.campuses.map((c) => ({ value: c.id, label: c.name })),
              },
              {
                name: 'toCampusIds',
                label: 'Into',
                type: 'checks',
                options: s.campuses.map((c) => ({ value: c.id, label: c.name })),
              },
            ]}
          />
        </section>
      )}
      {manage && !s.orgLevel && s.canOrgLevel && (
        <p className="notice">
          To use this campus's classes in your other campuses, switch to{' '}
          <strong>Whole organization</strong> from the campus menu at the top, then use "Use this
          class structure in other campuses" on this page.
        </p>
      )}
    </div>
  );
}
