import Link from 'next/link';
import { groupBy } from '../../../lib/format';
import { apiGet, can, isFamily, requireSession } from '../../../lib/session';
import { Icon } from '../../icons';
import { DataForm } from '../kit';
import { ModalButton } from '../modal-button';
import { campusLabel, Table } from '../ui';
import { ClassPicker, CopyCourses } from './course-controls';

export const metadata = { title: 'Courses' };

interface Course {
  id: string;
  name: string;
  code: string | null;
  teacherUserId: string | null;
  teacherName: string | null;
  classId: string | null;
  className: string | null;
  students: number;
  campusId?: string | null;
}
interface ClassRow {
  id: string;
  name: string;
  sectionName: string;
  campusId: string;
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

  const canManage = can(session, 'courses:manage');
  const [courses, classRows] = await Promise.all([
    apiGet<Course[]>('/courses'),
    canManage ? apiGet<ClassRow[]>('/academics/classes') : Promise.resolve(null),
  ]);
  // A course's class must come from the course's own campus.
  const classesFor = (campusId?: string | null) =>
    (classRows ?? [])
      .filter((c) => !campusId || c.campusId === campusId)
      .map((c) => ({ id: c.id, name: `${c.name} · ${c.sectionName}` }));
  const multi = session.campuses.length > 1;
  // Which classes already have a course of each name, so "Add to more classes" offers the rest.
  const taught = new Map<string, Set<string>>();
  for (const c of courses ?? []) {
    const k = c.name.toLowerCase();
    if (!taught.has(k)) taught.set(k, new Set());
    if (c.classId) taught.get(k)?.add(c.classId);
  }
  // One expandable group per course name; inside, a row per class, in class order.
  const groups = groupBy(
    [...(courses ?? [])].sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        (a.className ?? '').localeCompare(b.className ?? '', undefined, { numeric: true }),
    ),
    (c) => c.name.toLowerCase(),
  );
  const moreClasses = (c: Course) =>
    classesFor(c.campusId).filter((o) => !taught.get(c.name.toLowerCase())?.has(o.id));

  return (
    <div className="stack">
      <div className="page-head-row">
        <div className="page-head">
          <h1>Courses</h1>
          <p>{canManage ? 'Every course in your institution.' : 'The courses you teach.'}</p>
        </div>
        {canManage && (
          <div className="row">
            {session.orgLevel && multi && (
              <ModalButton
                label="Use in other campuses"
                title="Use these courses in other campuses"
                className="btn secondary"
                icon={null}
              >
                <CopyCourses campuses={session.campuses} />
              </ModalButton>
            )}
            <Link className="btn" href="/courses/new">
              <Icon name="plus" size={18} />
              New course
            </Link>
          </div>
        )}
      </div>
      {groups.length === 0 ? (
        <p className="empty-state card">
          {canManage
            ? 'No courses yet. Create the first one.'
            : 'No courses are assigned to you yet.'}
        </p>
      ) : (
        <div className="course-groups">
          {groups.map(([key, rows]) => {
            const first = rows[0] as Course;
            const students = rows.reduce((n, c) => n + c.students, 0);
            const more = canManage ? moreClasses(first) : [];
            return (
              <details key={key} className="course-group card">
                <summary>
                  <span className="cg-name">
                    <Icon name="chevron" size={16} />
                    <strong>{first.name}</strong>
                  </span>
                  <span className="muted">
                    {rows.length} class{rows.length === 1 ? '' : 'es'} · {students} student
                    {students === 1 ? '' : 's'}
                    {multi &&
                      ` · ${[...new Set(rows.map((c) => campusLabel(c.campusId, session.campuses)))].join(', ')}`}
                  </span>
                  {more.length > 0 && (
                    <ModalButton
                      label="Add classes"
                      title={`Teach ${first.name} to more classes`}
                      className="btn secondary small"
                      icon={null}
                    >
                      <DataForm
                        endpoint={`/courses/${first.id}/classes`}
                        submit="Add to these classes"
                        done="Added."
                        fields={[
                          {
                            name: 'classIds',
                            label: `Also teach ${first.name} to`,
                            type: 'checks',
                            options: more.map((o) => ({ value: o.id, label: o.name })),
                          },
                        ]}
                      />
                    </ModalButton>
                  )}
                </summary>
                <Table
                  rows={rows}
                  id={(c) => c.id}
                  empty=""
                  cols={[
                    {
                      h: 'Class',
                      r: (c) =>
                        canManage ? (
                          <ClassPicker
                            courseId={c.id}
                            label={`Classes of ${c.name}`}
                            current={c.classId ? { id: c.classId, name: c.className ?? '' } : null}
                            options={classesFor(c.campusId)}
                            taken={[...(taught.get(c.name.toLowerCase()) ?? [])]}
                          />
                        ) : (
                          (c.className ?? 'No class')
                        ),
                    },
                    { h: 'Code', r: (c) => c.code ?? <span className="muted">—</span> },
                    {
                      // Set in the timetable: the teacher who takes this course's lessons.
                      h: 'Teacher',
                      r: (c) =>
                        c.teacherName ?? <span className="muted">Set in the timetable</span>,
                    },
                    {
                      h: 'Students',
                      r: (c) => (
                        <Link href={`/courses/${c.id}`}>
                          {c.students} student{c.students === 1 ? '' : 's'}
                        </Link>
                      ),
                    },
                    ...(multi
                      ? [
                          {
                            h: 'Campus',
                            r: (c: Course) => campusLabel(c.campusId, session.campuses),
                          },
                        ]
                      : []),
                    ...(canManage
                      ? [
                          {
                            h: '',
                            right: true,
                            r: (c: Course) => (
                              <ModalButton
                                label="Edit"
                                title={`Edit ${c.name} · ${c.className ?? ''}`}
                                className="btn secondary small"
                                icon={null}
                              >
                                <DataForm
                                  method="PATCH"
                                  endpoint={`/courses/${c.id}`}
                                  submit="Save changes"
                                  done="Course saved."
                                  fields={[
                                    {
                                      name: 'name',
                                      label: 'Course name',
                                      required: true,
                                      maxLength: 100,
                                      defaultValue: c.name,
                                    },
                                    {
                                      name: 'code',
                                      label: 'Code',
                                      maxLength: 20,
                                      defaultValue: c.code ?? '',
                                    },
                                    {
                                      name: 'classId',
                                      label: 'Class',
                                      type: 'select',
                                      required: true,
                                      defaultValue: c.classId ?? '',
                                      options: classesFor(c.campusId).map((o) => ({
                                        value: o.id,
                                        label: o.name,
                                      })),
                                    },
                                  ]}
                                />
                              </ModalButton>
                            ),
                          },
                        ]
                      : []),
                  ]}
                />
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
