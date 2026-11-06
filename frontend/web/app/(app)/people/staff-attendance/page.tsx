import { todayPk } from '../../../../lib/format';
import { apiGet, can, requireSession } from '../../../../lib/session';
import { ActionButton, DataForm } from '../../kit';
import { Card, opts, PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Staff Attendance' };

export default async function StaffAttendancePage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const s = await requireSession();
  const manage = can(s, 'staffattendance:manage');
  const month = (await searchParams).month ?? todayPk().slice(0, 7);
  const me = await apiGet<{
    date: string;
    status: string | null;
    checkIn: string | null;
    checkOut: string | null;
  }>('/staff-attendance/me');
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
        }[]
      >(`/staff-attendance?month=${month}`)) ?? [])
    : [];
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
          <div className="row">
            {!me.checkIn && <ActionButton label="Check in" endpoint="/staff-attendance/check-in" />}
            {me.checkIn && !me.checkOut && (
              <ActionButton label="Check out" endpoint="/staff-attendance/check-out" />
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
            <button className="btn" type="submit">
              Show
            </button>
          </form>
          <Table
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
            ]}
          />
          <h2>Record a day</h2>
          <DataForm
            method="PUT"
            endpoint="/staff-attendance"
            submit="Save"
            fields={[
              {
                name: 'userId',
                label: 'Staff member',
                type: 'select',
                required: true,
                options: opts(
                  staff,
                  (x) => x.userId,
                  (x) => x.name,
                ),
              },
              {
                name: 'date',
                label: 'Date',
                type: 'date',
                required: true,
                defaultValue: todayPk(),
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
        </>
      )}
    </div>
  );
}
