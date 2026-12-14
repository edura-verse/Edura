import { apiClasses, apiGet, requireSession } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { PageHead } from '../../ui';
import { type Entry, Grid, type Period } from './grid';
import { PeriodForm } from './period-form';

export const metadata = { title: 'Timetables' };

interface Row extends Entry {
  classId: string;
  className: string;
}
type Sp = { classId?: string; teacherId?: string; roomId?: string };

export default async function TimetablePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const s = await requireSession();
  // os-s7: the institute's working days (Settings), not a fixed Monday to Saturday.
  const days = (await apiGet<{ days: number[] }>('/timetable/days'))?.days ?? [1, 2, 3, 4, 5, 6];
  const periods = (await apiGet<Period[]>('/timetable/periods')) ?? [];

  if (!s.permissions.includes('academics:read')) {
    // Students and guardians: their own class timetable (scope comes from the session).
    const mine =
      (await apiGet<{ studentUserId: string; studentName: string; entries: Row[] }[]>(
        '/me/timetable',
      )) ?? [];
    return (
      <div className="stack">
        <PageHead title="Timetable" sub="Your weekly lessons." />
        {mine.length === 0 && (
          <p className="empty-state card">No timetable has been published for your class yet.</p>
        )}
        {mine.map((m) => (
          <Grid
            key={m.studentUserId}
            heading={{
              kind: m.entries[0] ? `Timetable · ${m.entries[0].className}` : 'Timetable',
              name: m.studentName,
            }}
            days={days}
            periods={periods}
            entries={m.entries}
            courses={[]}
            teachers={[]}
            rooms={[]}
            canEdit={false}
          />
        ))}
      </div>
    );
  }

  // "Show" with a picker left on "—" sends it as an empty string: that means not chosen.
  const raw = await searchParams;
  const sp: Sp = {
    classId: raw.classId || undefined,
    teacherId: raw.teacherId || undefined,
    roomId: raw.roomId || undefined,
  };
  const manage = s.permissions.includes('academics:manage');
  const [classes, rooms, courseRows, staff] = await Promise.all([
    apiClasses(),
    apiGet<{ id: string; name: string; campusName: string }[]>('/academics/rooms'),
    manage
      ? apiGet<
          {
            id: string;
            name: string;
            classId: string | null;
            className: string | null;
            teacherUserId: string | null;
            campusId: string;
          }[]
        >('/courses')
      : Promise.resolve(null),
    manage
      ? apiGet<{ userId: string; name: string; role: string; isTeacher: boolean }[]>(
          '/people/staff',
        )
      : Promise.resolve(null),
  ]);
  // Lessons are courses: each brings its class, its subject and its usual teacher.
  const courses = (courseRows ?? [])
    .filter((c) => c.classId)
    .map((c) => ({
      id: c.id,
      classId: c.classId as string,
      teacherUserId: c.teacherUserId,
      campusId: c.campusId,
      name: [
        c.name,
        c.className,
        s.orgLevel && s.campuses.length > 1
          ? s.campuses.find((x) => x.id === c.campusId)?.name
          : null,
      ]
        .filter(Boolean)
        .join(' · '),
      courseName: c.name,
    }));
  // At organization level rooms from every campus are listed, so say which campus each is in.
  const roomOpts = (rooms ?? []).map((r) => ({
    id: r.id,
    name: s.orgLevel && r.campusName ? `${r.name} (${r.campusName})` : r.name,
  }));
  // Without the staff list (no academics:manage), a teacher can still pick themself.
  const teachers = staff
    ? staff
        .filter((x) => x.isTeacher || x.role === 'owner')
        .map((x) => ({ id: x.userId, name: x.name }))
    : s.roles.includes('teacher')
      ? [{ id: s.userId, name: s.displayName }]
      : [];
  // A teacher with nothing chosen sees their own week.
  const teacherId =
    sp.teacherId ??
    (!sp.classId && !sp.roomId && s.roles.includes('teacher') ? s.userId : undefined);
  // Every field chosen narrows the timetable: class + teacher + room shows only that class's
  // lessons with that teacher in that room.
  const picked = [
    {
      kind: 'Class',
      param: 'classId',
      id: sp.classId,
      name: (classes ?? []).find((c) => c.id === sp.classId)?.name,
    },
    {
      kind: 'Teacher',
      param: 'teacherUserId',
      id: teacherId,
      name:
        teachers.find((t) => t.id === teacherId)?.name ??
        (teacherId === s.userId ? s.displayName : undefined),
    },
    {
      kind: 'Room',
      param: 'roomId',
      id: sp.roomId,
      name: roomOpts.find((r) => r.id === sp.roomId)?.name,
    },
  ].filter((p): p is typeof p & { id: string } => Boolean(p.id));
  const headingName = picked
    .map((p) => p.name)
    .filter(Boolean)
    .join(' · ');
  const heading = headingName
    ? { kind: `${picked.map((p) => p.kind).join(' · ')} timetable`, name: headingName }
    : undefined;
  const q = new URLSearchParams(picked.map((p) => [p.param, p.id])).toString();
  const entries = q ? ((await apiGet<Row[]>(`/timetable/view?${q}`)) ?? []) : [];
  return (
    <div className="stack">
      <PageHead
        title="Timetables"
        sub="Weekly timetable by class, teacher or room; choose more than one to narrow it down. Double-bookings are refused."
      />
      <form className="inline-form form card card-body" method="get">
        <label>
          Class
          <select name="classId" defaultValue={sp.classId ?? ''}>
            <option value="">—</option>
            {(classes ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Teacher
          <select name="teacherId" defaultValue={teacherId ?? ''}>
            <option value="">—</option>
            {teachers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Room
          <select name="roomId" defaultValue={sp.roomId ?? ''}>
            <option value="">—</option>
            {roomOpts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <button className="btn" type="submit">
          Show
        </button>
      </form>
      {periods.length === 0 ? (
        <p className="empty-state card">
          {manage ? 'Define the day’s periods first (below).' : 'No periods have been set up yet.'}
        </p>
      ) : q ? (
        <Grid
          heading={heading}
          classId={sp.classId}
          days={days}
          periods={periods}
          entries={entries}
          courses={courses}
          teachers={teachers}
          rooms={roomOpts}
          // Only the whole class timetable is editable: with a teacher or room filter too, a slot
          // holding someone else's lesson would look empty.
          canEdit={manage && Boolean(sp.classId) && picked.length === 1}
        />
      ) : (
        <p className="empty-state card">
          Choose a class, teacher or room (or more than one) to see the timetable.
        </p>
      )}
      {manage && (
        <div className="grid-2">
          <div className="stack-sm">
            <h2>Add a period</h2>
            <PeriodForm
              picker={s.orgLevel && s.campuses.length > 1}
              periods={periods}
              courses={courses}
              teachers={teachers}
              rooms={roomOpts}
            />
          </div>
          <div className="stack-sm">
            <h2>Add a room</h2>
            <DataForm
              endpoint="/academics/rooms"
              campus="one"
              submit="Add room"
              fields={[
                {
                  name: 'name',
                  label: 'Room name',
                  required: true,
                  placeholder: 'e.g. Room 12, Science Lab',
                },
                { name: 'capacity', label: 'Capacity', type: 'number', min: 1 },
                {
                  name: 'roomType', // os-s7
                  label: 'Type of room',
                  type: 'select',
                  options: [
                    { value: 'classroom', label: 'Classroom' },
                    { value: 'lab', label: 'Science lab' },
                    { value: 'computer', label: 'Computer lab' },
                    { value: 'hall', label: 'Hall' },
                  ],
                },
              ]}
            />
            <p className="muted">{roomOpts.map((r) => r.name).join(', ') || 'No rooms yet.'}</p>
          </div>
        </div>
      )}
    </div>
  );
}
