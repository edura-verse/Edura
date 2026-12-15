import Link from 'next/link';
import { fmtDate, groupBy, todayPk } from '../../../../../lib/format';
import { apiGet, requirePermission } from '../../../../../lib/session';
import { PageHead, Pill } from '../../../ui';

export const metadata = { title: 'Leave Calendar' };

interface Day {
  userId: string;
  name: string;
  date: string;
  fraction: number;
  status: string;
  typeName: string;
}

const shift = (month: string, by: number) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};
const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

export default async function LeaveCalendar({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  await requirePermission('leave:approve');
  const asked = (await searchParams).month;
  const month = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : todayPk().slice(0, 7);
  const days = (await apiGet<Day[]>(`/leave/calendar?from=${month}-01&to=${lastDay(month)}`)) ?? [];
  const title = new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
  return (
    <div className="stack">
      <PageHead
        title="Leave Calendar"
        sub="Who is away on which day. Leave still waiting for a decision is marked."
      />
      <nav className="row" aria-label="Month">
        <Link className="btn small secondary" href={`/hr/leave/calendar?month=${shift(month, -1)}`}>
          Previous month
        </Link>
        <strong>{title}</strong>
        <Link className="btn small secondary" href={`/hr/leave/calendar?month=${shift(month, 1)}`}>
          Next month
        </Link>
      </nav>
      {days.length === 0 ? (
        <p className="empty-state card">Nobody is on leave this month.</p>
      ) : (
        groupBy(days, (d) => d.date).map(([date, list]) => (
          <section key={date} className="card">
            <header>
              <h2>{fmtDate(date)}</h2>
            </header>
            <ul className="card-body">
              {list.map((d) => (
                <li key={`${date}-${d.userId}`}>
                  {d.name}: {d.typeName}
                  {d.fraction === 0.5 ? ' (half day)' : ''}{' '}
                  <Pill tone={d.status === 'approved' ? 'ok' : 'warn'}>{d.status}</Pill>
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
