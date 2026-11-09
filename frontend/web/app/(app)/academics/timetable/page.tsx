import { apiClasses, apiGet, requireSession } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { opts, PageHead } from '../../ui';
import { type Entry, Grid, type Period } from './grid';

export const metadata = { title: 'Timetables' };

interface Row extends Entry {
  classId: string;
  className: string;
}
type Sp = { classId?: string; teacherId?: string; roomId?: string };

export default async function TimetablePage({ searchParams }: { searchParams: Promise<Sp> }) {
  const s = await requireSession();
  const days = [1, 2, 3, 4, 5, 6];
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
          <div key={m.studentUserId} className="stack-sm">
            <h2>{m.studentName}</h2>
            <Grid
              days={days}
              periods={periods}
              entries={m.entries}
              subjects={[]}
              teachers={[]}
              rooms={[]}
              canEdit={false}
            />
          </div>
        ))}
      </div>
    );
  }

  const sp = await searchParams;
  const manage = s.permissions.includes('academics:manage');
  const [classes, rooms, subjects, staff] = await Promise.all([
    apiClasses(),
    apiGet<{ id: string; name: string }[]>('/academics/rooms'),
    apiGet<{ id: string; name: string }[]>('/academics/subjects'),
    manage
      ? apiGet<{ userId: string; name: string; role: string }[]>('/people/staff')
      : Promise.resolve(null),
  ]);
  const teachers = (staff ?? [])
    .filter((x) => x.role === 'teacher' || x.role === 'owner')
    .map((x) => ({ id: x.userId, name: x.name }));
  const q = sp.classId
    ? `classId=${sp.classId}`
    : sp.teacherId
      ? `teacherUserId=${sp.teacherId}`
      : sp.roomId
        ? `roomId=${sp.roomId}`
        : s.roles.includes('teacher')
          ? `teacherUserId=${s.userId}`
          : '';
  const entries = q ? ((await apiGet<Row[]>(`/timetable/view?${q}`)) ?? []) : [];
  return (
    <div className="stack">
      <PageHead
        title="Timetables"
        sub="Weekly timetable by class, teacher or room. Double-bookings are refused."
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
          <select name="teacherId" defaultValue={sp.teacherId ?? ''}>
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
            {(rooms ?? []).map((c) => (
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
          classId={sp.classId}
          days={days}
          periods={periods}
          entries={entries}
          subjects={subjects ?? []}
          teachers={teachers}
          rooms={rooms ?? []}
          canEdit={manage && Boolean(sp.classId)}
        />
      ) : (
        <p className="empty-state card">Choose a class, teacher or room to see its timetable.</p>
      )}
      {manage && (
        <div className="grid-2">
          <div className="stack-sm">
            <h2>Add a period or break</h2>
            <DataForm
              endpoint="/timetable/periods"
              campus="shared"
              submit="Add period"
              fields={[
                {
                  name: 'periodNo',
                  label: 'Number (order in the day)',
                  type: 'number',
                  required: true,
                  min: 1,
                  max: 30,
                  defaultValue: periods.length + 1,
                },
                {
                  name: 'name',
                  label: 'Name',
                  required: true,
                  placeholder: 'e.g. Period 1, Recess',
                },
                { name: 'startsAt', label: 'Starts', type: 'time', required: true },
                { name: 'endsAt', label: 'Ends', type: 'time', required: true },
                { name: 'isBreak', label: 'This is a break (no lessons)', type: 'checkbox' },
              ]}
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
              ]}
            />
            <p className="muted">
              {opts(
                rooms ?? [],
                (r) => r.id,
                (r) => r.name,
              )
                .map((r) => r.label)
                .join(', ') || 'No rooms yet.'}
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
