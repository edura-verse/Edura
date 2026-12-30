import { redirect } from 'next/navigation';
import { apiClasses, apiGet, requireSession } from '../../../../../lib/session';
import { DataForm } from '../../../kit';
import { personChoices } from '../../../person-choices';
import { PageHead } from '../../../ui';
import { PERIODS } from '../../format';

export const metadata = { title: 'Schedule a report' };

interface Report {
  key: string;
  title: string;
  filters: string[];
  formats: string[];
}
interface Person {
  userId: string;
  name: string;
  role: string;
}
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/** os-s10: send a report to staff on a timetable. A new page: it is a choice with several settings. */
export default async function NewSchedule({
  searchParams,
}: {
  searchParams: Promise<{ report?: string; classId?: string }>;
}) {
  const s = await requireSession();
  const sp = await searchParams;
  const list = (await apiGet<Report[]>('/reports')) ?? [];
  const report = list.find((r) => r.key === sp.report);
  if (!report) redirect('/reports');
  const classes = report.filters.includes('class') ? ((await apiClasses()) ?? []) : [];
  // Only people who hold people:read can be listed; the API re-checks each recipient anyway.
  const staff = ((await apiGet<Person[]>('/people/staff')) ?? []).filter(
    (p) => p.userId !== s.userId,
  );
  return (
    <div className="stack narrow-page">
      <PageHead
        title={`Schedule: ${report.title}`}
        sub="Edura makes the report at the time you choose and puts the file in the Scheduled reports page of everyone you pick. Each person must be allowed to open this report, and it is checked again every time it runs. It covers the campus you are working in, or every campus at organization level."
      />
      <DataForm
        endpoint="/reports/schedules"
        submit="Schedule report"
        goto="/reports/scheduled"
        extra={{ reportKey: report.key }}
        fields={[
          { name: 'title', label: 'Name (optional)', maxLength: 120, placeholder: report.title },
          ...(report.filters.includes('dateRange')
            ? [
                {
                  name: 'period',
                  label: 'Period covered',
                  type: 'select' as const,
                  required: true,
                  defaultValue: 'last_7_days',
                  options: PERIODS.map(([value, label]) => ({ value, label })),
                  hint: 'Worked out again every time the report runs.',
                },
              ]
            : [
                {
                  name: 'period',
                  label: 'Period',
                  type: 'select' as const,
                  required: true,
                  options: [{ value: 'last_30_days', label: 'As it stands on the day' }],
                },
              ]),
          ...(classes.length
            ? [
                {
                  name: 'classId',
                  label: 'Class',
                  type: 'select' as const,
                  defaultValue: sp.classId ?? '',
                  options: [
                    { value: '', label: 'All classes' },
                    ...classes.map((c) => ({ value: c.id, label: c.name })),
                  ],
                },
              ]
            : []),
          {
            name: 'frequency',
            label: 'How often',
            type: 'select',
            required: true,
            defaultValue: 'weekly',
            options: [
              { value: 'daily', label: 'Every day' },
              { value: 'weekly', label: 'Every week' },
              { value: 'monthly', label: 'Every month' },
            ],
          },
          {
            name: 'weekday',
            label: 'Day of the week (weekly only)',
            type: 'select',
            numeric: true,
            defaultValue: '1',
            options: WEEKDAYS.map((d, i) => ({ value: String(i + 1), label: d })),
          },
          {
            name: 'dayOfMonth',
            label: 'Day of the month (monthly only)',
            type: 'number',
            min: 1,
            max: 28,
            hint: 'From 1 to 28, so every month has it.',
          },
          {
            name: 'hour',
            label: 'Time (Pakistan)',
            type: 'select',
            numeric: true,
            required: true,
            defaultValue: '7',
            options: Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hour(h) })),
          },
          {
            name: 'format',
            label: 'File',
            type: 'select',
            required: true,
            defaultValue: report.formats.includes('xlsx') ? 'xlsx' : (report.formats[0] ?? 'csv'),
            options: report.formats.map((f) => ({
              value: f,
              label: { csv: 'CSV', xlsx: 'Excel', pdf: 'PDF' }[f] ?? f,
            })),
          },
          {
            name: 'recipients',
            label: 'Who gets it',
            type: 'searchmany',
            defaultValue: [s.userId],
            options: [
              { value: s.userId, label: 'You' },
              ...personChoices(staff.map((p) => ({ ...p, detail: p.role }))),
            ],
          },
        ]}
      />
    </div>
  );
}
