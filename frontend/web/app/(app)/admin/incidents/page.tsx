import Link from 'next/link';
import { todayPk } from '../../../../lib/format';
import { apiGet, can, requirePermission } from '../../../../lib/session';
import { DataForm } from '../../kit';
import { type Choosable, personChoices } from '../../person-choices';
import { PageHead, Pill, SideCard, Table } from '../../ui';

export const metadata = { title: 'Incidents' };

interface I {
  id: string;
  category: string;
  severity: string;
  status: string;
  description: string;
  occurredAt: string;
  subject: string | null;
  reporter: string;
  reviewer: string | null;
}
const SEV: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  low: undefined,
  medium: 'warn',
  high: 'danger',
  critical: 'danger',
};

export default async function Incidents() {
  const s = await requirePermission('incidents:report');
  const manage = can(s, 'incidents:manage');
  const [rows, people] = await Promise.all([
    apiGet<I[]>('/incidents'),
    manage ? apiGet<Choosable[]>('/incidents/people') : Promise.resolve(null),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="Incidents"
        sub={
          manage
            ? 'All reported incidents. These records are private to reporters, assigned reviewers and administrators.'
            : 'Report an incident. You can see only the reports you made or are assigned to review.'
        }
      />
      <div className="page-split">
        <Table
          title="Incidents"
          unit={['incident', 'incidents']}
          rows={rows ?? []}
          id={(r) => r.id}
          empty="No incidents."
          cols={[
            {
              h: 'When',
              r: (r) =>
                new Date(r.occurredAt).toLocaleString('en-GB', { timeZone: 'Asia/Karachi' }),
            },
            {
              h: 'Incident',
              r: (r) => <Link href={`/admin/incidents/${r.id}`}>{r.description.slice(0, 80)}</Link>,
            },
            { h: 'Category', r: (r) => r.category.replace('_', ' ') },
            { h: 'About', r: (r) => r.subject ?? '—' },
            { h: 'Severity', r: (r) => <Pill tone={SEV[r.severity]}>{r.severity}</Pill> },
            { h: 'Status', r: (r) => <Pill>{r.status}</Pill> },
            { h: 'Reviewer', r: (r) => r.reviewer ?? '—' },
          ]}
        />
        <div className="side-stack">
          <SideCard icon="shield" title="Report an incident">
            <DataForm
              endpoint="/incidents"
              campus="one"
              submit="Report"
              goto="/admin/incidents/{id}"
              fields={[
                {
                  name: 'category',
                  label: 'Category',
                  type: 'select',
                  required: true,
                  options: [
                    'behavior',
                    'safety',
                    'bullying',
                    'property',
                    'health',
                    'staff_conduct',
                    'other',
                  ].map((c) => ({ value: c, label: c.replace('_', ' ') })),
                },
                {
                  name: 'severity',
                  label: 'Severity',
                  type: 'select',
                  required: true,
                  defaultValue: 'low',
                  options: ['low', 'medium', 'high', 'critical'].map((c) => ({
                    value: c,
                    label: c,
                  })),
                },
                ...(manage
                  ? [
                      {
                        name: 'subjectUserId',
                        label: 'Student or staff member involved',
                        type: 'search' as const,
                        options: personChoices(people ?? []),
                        hint: 'Name, class, roll number or employee ID',
                      },
                    ]
                  : []),
                {
                  name: 'occurredAt',
                  label: 'When did it happen? (Pakistan time)',
                  type: 'datetime-local',
                  required: true,
                  maxDate: todayPk(),
                },
                {
                  name: 'description',
                  label: 'What happened?',
                  type: 'textarea',
                  required: true,
                  maxLength: 3000,
                },
                { name: 'involved', label: 'Others involved or witnesses', maxLength: 500 },
                { name: 'evidenceRef', label: 'Evidence (link)', maxLength: 300 },
              ]}
            />
          </SideCard>
        </div>
      </div>
    </div>
  );
}
