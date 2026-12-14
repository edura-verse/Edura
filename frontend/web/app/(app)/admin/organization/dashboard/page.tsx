import { fmtDate, pkr } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { bps } from '../../../reports/format';
import { PageHead, Stat, Table } from '../../../ui';
import { NoAccess, OrgTabs } from '../head-office';

export const metadata = { title: 'Organization Dashboard' };

interface Line {
  students: number;
  staff: number;
  teachers: number;
  studentAttendanceBps: number | null;
  collectedMinor: number;
  billedMinor: number;
  outstandingMinor: number;
  collectionRateBps: number | null;
}
interface Dash {
  month: { from: string; to: string };
  attendanceRange: { from: string; to: string };
  campuses: number;
  total: Line;
  institutes: (Line & { institutionId: string; institution: string; campuses: number })[];
}

/** os-s10: the whole organization at a glance, from head-office totals only (no individual records). */
export default async function OrgDashboard() {
  await requirePermission('org:reports');
  const d = await apiGet<Dash>('/org/dashboard');
  return (
    <div className="stack">
      <PageHead
        title="Organization Dashboard"
        sub="Every institute and campus in one place. These are totals only: to see a person you open that institute."
      />
      <OrgTabs active="/admin/organization/dashboard" />
      {!d ? (
        <NoAccess />
      ) : (
        <>
          <dl className="stats">
            <Stat
              label="Active students"
              value={d.total.students.toLocaleString('en-PK')}
              icon="students"
            />
            <Stat
              label="Staff"
              value={d.total.staff.toLocaleString('en-PK')}
              icon="staff"
              hue="green"
            />
            <Stat
              label="Attendance, last 30 days"
              value={bps(d.total.studentAttendanceBps)}
              icon="attendance"
              hue="green"
            />
            <Stat
              label="Fees collected this month"
              value={pkr(d.total.collectedMinor)}
              icon="fees"
              hue="amber"
            />
            <Stat
              label="Fees outstanding (due this month)"
              value={pkr(d.total.outstandingMinor)}
              icon="fees"
              hue="red"
            />
          </dl>
          <p className="hint">
            Fees: {fmtDate(d.month.from)} to {fmtDate(d.month.to)}. Attendance:{' '}
            {fmtDate(d.attendanceRange.from)} to {fmtDate(d.attendanceRange.to)}. {d.campuses}{' '}
            campus{d.campuses === 1 ? '' : 'es'} in {d.institutes.length} institute
            {d.institutes.length === 1 ? '' : 's'}.
          </p>
          <Table
            rows={d.institutes}
            id={(r) => r.institutionId}
            empty="No institutes yet."
            cols={[
              { h: 'Institute', r: (r) => r.institution },
              { h: 'Campuses', r: (r) => r.campuses, right: true },
              { h: 'Students', r: (r) => r.students.toLocaleString('en-PK'), right: true },
              { h: 'Staff', r: (r) => r.staff.toLocaleString('en-PK'), right: true },
              { h: 'Attendance', r: (r) => bps(r.studentAttendanceBps), right: true },
              { h: 'Collected', r: (r) => pkr(r.collectedMinor), right: true },
              { h: 'Outstanding', r: (r) => pkr(r.outstandingMinor), right: true },
              { h: 'Collected of due', r: (r) => bps(r.collectionRateBps), right: true },
            ]}
          />
        </>
      )}
    </div>
  );
}
