import { todayPk } from '../../../../lib/format';
import { hint, hintProps } from '../../../../lib/hints';
import { apiGet, can, requireSession } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { CheckInButtons, type MyDay } from '../../attendance-prompt';
import { ActionButton, DataForm } from '../../kit';
import { personChoices } from '../../person-choices';
import { Card, opts, PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Staff Attendance' };

export default async function StaffAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; day?: string }>;
}) {
  const s = await requireSession();
  const manage = can(s, 'staffattendance:manage');
  const q = await searchParams;
  const month = q.month ?? todayPk().slice(0, 7);
  const day = q.day ?? todayPk();
  const me = await apiGet<MyDay & { date: string; checkOut: string | null }>(
    '/staff-attendance/me',
  );
  const rows = manage
    ? ((await apiGet<
        {
          userId: string;
          name: string;
          present: number;
          absent: number;
          late: number;
          leave: number;
          hours: number;
          minutesLate: number;
          notCheckedIn: number;
        }[]
      >(`/staff-attendance?month=${month}`)) ?? [])
    : [];
  const detail = manage
    ? await apiGet<{
        records: {
          userId: string;
          name: string;
          status: string;
          checkIn: string | null;
          minutesLate: number;
          method: string;
          campus: string | null;
          photo: string | null;
          evidence: {
            wifi?: boolean;
            distance_m?: number | null;
            accuracy_m?: number | null;
          } | null;
          warning: string | null;
        }[];
        attempts: { id: string; name: string; reason: string; at: string; photo: string | null }[];
      }>(`/staff-attendance/day?date=${day}`)
    : null;
  const selfie = (id: string | null) =>
    id ? (
      // biome-ignore lint/performance/noImgElement: a private API image, not a static asset
      <img
        src={`/api/staff-attendance/photos/${id}`}
        alt="Selfie taken at check-in"
        width={56}
        height={56}
        style={{ objectFit: 'cover', borderRadius: 8 }}
      />
    ) : (
      '—'
    );
  const where = (e: NonNullable<typeof detail>['records'][number]['evidence']) =>
    !e
      ? '—'
      : e.wifi
        ? 'Campus Wi-Fi'
        : e.distance_m != null
          ? `${e.distance_m} m from campus (±${e.accuracy_m ?? '?'} m)`
          : '—';
  const REASON: Record<string, string> = {
    FACE_NOT_FOUND: 'No clear face',
    FACE_NOT_MATCHED: 'Face did not match',
    LIVENESS_FAILED: 'Head turns wrong',
    LOCATION_OUTSIDE_SCHOOL: 'Outside campus',
    LOCATION_TOO_IMPRECISE: 'Location imprecise',
    SCHOOL_WIFI_REQUIRED: 'Not on campus Wi-Fi',
  };
  const staff = manage
    ? ((await apiGet<{ userId: string; name: string }[]>('/people/staff')) ?? [])
    : [];
  const t = (iso: string | null) =>
    iso
      ? new Date(iso).toLocaleTimeString('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'Asia/Karachi',
        })
      : '—';
  return (
    <div className="stack">
      <PageHead
        title="Staff Attendance"
        sub="Check in and out, and see monthly summaries and working hours."
      />
      {me && (
        <Card title="Today">
          <p>
            {me.status ? <Pill tone="ok">{me.status}</Pill> : <Pill>Not checked in</Pill>} Check-in{' '}
            {t(me.checkIn)} · Check-out {t(me.checkOut)}
          </p>
          {manage && !me.faceRequired && (
            <p className="muted">
              Face check-in is off for this campus. Set the campus location under Admin → Campuses
              to turn it on.
            </p>
          )}
          <div className="row">
            <CheckInButtons me={me} />
            {me.checkIn && !me.checkOut && (
              <ActionButton
                label="Check out"
                endpoint="/staff-attendance/check-out"
                hint={hint('attendance.staff.check_out')}
              />
            )}
          </div>
        </Card>
      )}
      {manage && (
        <>
          <form method="get" className="inline-form form card card-body">
            <label>
              Month
              <input type="month" name="month" defaultValue={month} />
            </label>
            <button className="btn" type="submit" {...hintProps('attendance.staff.month')}>
              Show
            </button>
          </form>
          <div className="page-split">
            <Table
              title="Monthly summary"
              unit={['staff member', 'staff members']}
              rows={rows}
              id={(r) => r.userId}
              empty="No staff attendance recorded for this month."
              cols={[
                { h: 'Staff member', r: (r) => r.name },
                { h: 'Present', r: (r) => r.present },
                { h: 'Late', r: (r) => r.late },
                { h: 'Absent', r: (r) => r.absent },
                { h: 'Leave', r: (r) => r.leave },
                { h: 'Hours worked', r: (r) => r.hours },
                { h: 'Minutes late', r: (r) => r.minutesLate },
                { h: 'Not checked in', r: (r) => r.notCheckedIn },
              ]}
            />
            <div className="side-stack">
              <SideCard icon="calendar" title="Record a day">
                <DataForm
                  method="PUT"
                  endpoint="/staff-attendance"
                  submit="Save"
                  hint={hint('attendance.staff.record')}
                  fields={[
                    {
                      name: 'userId',
                      label: 'Staff member',
                      type: 'search',
                      required: true,
                      options: personChoices(staff),
                    },
                    {
                      name: 'date',
                      label: 'Date',
                      type: 'date',
                      required: true,
                      defaultValue: todayPk(),
                      maxDate: todayPk(),
                    },
                    {
                      name: 'status',
                      label: 'Status',
                      type: 'select',
                      required: true,
                      options: ['present', 'absent', 'late', 'leave'].map((x) => ({
                        value: x,
                        label: x,
                      })),
                    },
                  ]}
                />
              </SideCard>
            </div>
          </div>
          <h2>Day detail</h2>
          <form method="get" className="inline-form form card card-body">
            <input type="hidden" name="month" value={month} />
            <label>
              Date
              <DateInput name="day" defaultValue={day} />
            </label>
            <button className="btn" type="submit" {...hintProps('attendance.staff.day')}>
              Show
            </button>
          </form>
          <Table
            rows={detail?.records ?? []}
            id={(r) => r.userId}
            empty="Nobody is recorded for this day."
            cols={[
              { h: 'Photo', r: (r) => selfie(r.photo) },
              { h: 'Staff member', r: (r) => r.name },
              { h: 'Time', r: (r) => t(r.checkIn) },
              {
                h: 'Status',
                r: (r) => (
                  <>
                    <Pill tone={r.status === 'late' ? 'warn' : 'ok'}>{r.status}</Pill>
                    {r.minutesLate > 0 && ` ${r.minutesLate} min`}
                  </>
                ),
              },
              { h: 'Method', r: (r) => (r.method === 'face' ? 'Face' : 'Recorded by hand') },
              { h: 'Where', r: (r) => `${where(r.evidence)}${r.campus ? ` · ${r.campus}` : ''}` },
              { h: 'Warning', r: (r) => r.warning ?? '' },
            ]}
          />
          {!!detail?.attempts.length && (
            <>
              <h3>Refused check-ins</h3>
              <Table
                rows={detail.attempts}
                id={(r) => r.id}
                empty="No refused check-ins."
                cols={[
                  { h: 'Photo', r: (r) => selfie(r.photo) },
                  { h: 'Staff member', r: (r) => r.name },
                  { h: 'Time', r: (r) => t(r.at) },
                  { h: 'Reason', r: (r) => REASON[r.reason] ?? r.reason },
                ]}
              />
            </>
          )}
        </>
      )}
    </div>
  );
}
