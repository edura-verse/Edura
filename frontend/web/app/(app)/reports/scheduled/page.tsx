import { fmtDateTime } from '../../../../lib/format';
import { apiGet, requireSession } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';
import { PERIODS } from '../format';

export const metadata = { title: 'Scheduled reports' };

interface Schedule {
  id: string;
  reportKey: string;
  title: string;
  period: string;
  frequency: 'daily' | 'weekly' | 'monthly';
  weekday: number | null;
  dayOfMonth: number | null;
  hour: number;
  format: string;
  active: boolean;
  nextRunAt: string;
  lastRunAt: string | null;
  mine: boolean;
  recipients: number;
}
interface Run {
  id: string;
  title: string;
  status: 'done' | 'failed';
  fileName: string | null;
  sizeBytes: number | null;
  rows: number | null;
  error: string | null;
  createdAt: string;
}
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const when = (s: Schedule) =>
  `${s.frequency === 'daily' ? 'Every day' : s.frequency === 'weekly' ? `Every ${DAYS[(s.weekday ?? 1) - 1]}` : `On day ${s.dayOfMonth} of each month`} at ${String(s.hour).padStart(2, '0')}:00`;
const size = (b: number | null) =>
  b === null
    ? ''
    : b < 1024 * 1024
      ? `${Math.max(1, Math.round(b / 1024))} KB`
      : `${(b / 1024 / 1024).toFixed(1)} MB`;

/** os-s10: the reports that are sent on a timetable, and the files they have made. */
export default async function Scheduled() {
  await requireSession();
  const [schedules, runs] = await Promise.all([
    apiGet<Schedule[]>('/reports/schedules'),
    apiGet<Run[]>('/reports/runs'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Scheduled reports"
        sub="Reports Edura makes for you on a timetable. The file waits here (kept for 30 days) and you also get a notification. To add one, open a report and choose Schedule this report."
      />
      <h2>Timetables</h2>
      <Table
        rows={schedules ?? []}
        id={(r) => r.id}
        empty="Nothing is scheduled. Open a report under Reports and choose Schedule this report."
        cols={[
          { h: 'Report', r: (r) => r.title },
          { h: 'When', r: (r) => when(r) },
          { h: 'Covers', r: (r) => PERIODS.find(([k]) => k === r.period)?.[1] ?? r.period },
          { h: 'File', r: (r) => r.format.toUpperCase() },
          { h: 'People', r: (r) => r.recipients },
          { h: 'Next', r: (r) => (r.active ? fmtDateTime(r.nextRunAt) : <Pill>Paused</Pill>) },
          {
            h: '',
            right: true,
            r: (r) =>
              r.mine ? (
                <span className="row">
                  <ActionButton
                    label={r.active ? 'Pause' : 'Resume'}
                    method="PATCH"
                    endpoint={`/reports/schedules/${r.id}`}
                    body={{ active: !r.active }}
                  />
                  <ActionButton
                    label="Delete"
                    method="DELETE"
                    endpoint={`/reports/schedules/${r.id}`}
                    confirm={`Stop sending "${r.title}"? Files already made stay for 30 days.`}
                    tone="danger"
                  />
                </span>
              ) : (
                <Pill>Sent to you</Pill>
              ),
          },
        ]}
      />
      <h2>Files made</h2>
      <Table
        rows={runs ?? []}
        id={(r) => r.id}
        empty="No scheduled report has run yet."
        cols={[
          { h: 'Report', r: (r) => r.title },
          { h: 'Made', r: (r) => fmtDateTime(r.createdAt) },
          {
            h: 'Result',
            r: (r) =>
              r.status === 'done' ? (
                <Pill tone="ok">{r.rows} rows</Pill>
              ) : (
                <Pill tone="danger">Failed</Pill>
              ),
          },
          {
            h: '',
            right: true,
            r: (r) =>
              r.status === 'done' ? (
                <a className="btn small secondary" href={`/api/reports/runs/${r.id}/file`} download>
                  Download ({size(r.sizeBytes)})
                </a>
              ) : (
                <span className="hint">
                  {r.error
                    ? 'It could not be made, so the timetable was paused. The person who set it up was told.'
                    : ''}
                </span>
              ),
          },
        ]}
      />
    </div>
  );
}
