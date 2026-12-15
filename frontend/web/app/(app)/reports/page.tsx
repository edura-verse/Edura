import Link from 'next/link';
import { Fragment } from 'react';
import { groupBy } from '../../../lib/format';
import { apiGet, requireSession } from '../../../lib/session';
import { ActionLink, Card, PageHead } from '../ui';

export const metadata = { title: 'Reports' };

interface Report {
  key: string;
  title: string;
  description: string;
  group: string;
  formats: string[];
}

/** os-s10: every report this person may open, by area. Each report names its own permission and plan feature. */
export default async function Reports() {
  await requireSession();
  const list = (await apiGet<Report[]>('/reports')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Reports"
        sub="Pick a report, narrow it by dates, campus or class, then read it here or download it as CSV, Excel or PDF. You only see the reports your role may open."
        actions={<ActionLink href="/reports/scheduled">Scheduled reports</ActionLink>}
      />
      {!list.length && (
        <p className="empty-state card">No reports are available for your role and plan.</p>
      )}
      {groupBy(list, (r) => r.group).map(([group, rows]) => (
        <Card key={group} title={group}>
          <dl className="kv">
            {rows.map((r) => (
              <Fragment key={r.key}>
                <dt>
                  <Link href={`/reports/${r.key}`}>{r.title}</Link>
                </dt>
                <dd>{r.description}</dd>
              </Fragment>
            ))}
          </dl>
        </Card>
      ))}
    </div>
  );
}
