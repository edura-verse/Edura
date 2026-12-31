import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill } from '../../ui';
import s from '../admissions.module.css';
import { Contact, type Enquiry } from '../ui';

export const metadata = { title: 'Follow-ups' };

interface Cal {
  from: string;
  to: string;
  today: string;
  days: { date: string; count: number }[];
  rows: Enquiry[];
}

const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

export default async function FollowUpsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; owner?: string }>;
}) {
  await requirePermission('admissions:read');
  const q = await searchParams;
  const qs = new URLSearchParams(
    Object.entries({ from: q.from, owner: q.owner }).filter(([, v]) => v) as [string, string][],
  ).toString();
  const cal = await apiGet<Cal>(`/admissions/follow-ups${qs ? `?${qs}` : ''}`);
  if (!cal) return <p className="empty-state card">The calendar could not be loaded.</p>;
  const days = Array.from({ length: 7 }, (_, i) => addDays(cal.from, i));
  const mine = q.owner === 'me';
  const link = (from: string) => `/admissions/follow-ups?from=${from}${mine ? '&owner=me' : ''}`;
  const overdue = await apiGet<{ rows: Enquiry[]; total: number }>(
    `/admissions/enquiries?followUp=overdue&pageSize=10${mine ? '&owner=me' : ''}`,
  );
  return (
    <div className="stack">
      <PageHead
        title="Follow-ups"
        sub="Who to call and when."
        actions={
          <>
            <Link className="btn secondary" href={link(addDays(cal.from, -7))}>
              Previous week
            </Link>
            <Link className="btn secondary" href={link(cal.today)}>
              This week
            </Link>
            <Link className="btn secondary" href={link(addDays(cal.from, 7))}>
              Next week
            </Link>
            <Link
              className="btn secondary"
              href={`/admissions/follow-ups?from=${cal.from}${mine ? '' : '&owner=me'}`}
            >
              {mine ? 'Show everyone' : 'Only mine'}
            </Link>
          </>
        }
      />
      {overdue && overdue.total > 0 && (
        <section className="card card-body">
          <h2>
            Overdue <Pill tone="danger">{overdue.total}</Pill>
          </h2>
          <ul className={s.list}>
            {overdue.rows.map((e) => (
              <li key={e.id}>
                <Link href={`/admissions/enquiries/${e.id}`}>{e.childName}</Link> · {e.guardianName}{' '}
                · was due {fmtDate(e.nextFollowUpOn)}
              </li>
            ))}
          </ul>
          {overdue.total > overdue.rows.length && (
            <Link href="/admissions/enquiries?followUp=overdue">
              See all {overdue.total} overdue
            </Link>
          )}
        </section>
      )}
      <div className={s.weekBox}>
        <div className={s.week}>
          {days.map((d) => {
            const items = cal.rows.filter((r) => r.nextFollowUpOn === d);
            return (
              <section
                key={d}
                className={`${s.day} ${d === cal.today ? s.today : ''}`}
                aria-label={fmtDate(d)}
              >
                <h2>
                  {new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', {
                    weekday: 'short',
                    timeZone: 'UTC',
                  })}{' '}
                  {fmtDate(d)} {d === cal.today && <Pill tone="ok">Today</Pill>}
                </h2>
                {items.length === 0 && <p className="muted">Nothing due.</p>}
                {items.map((e) => (
                  <div key={e.id} className="stack-sm">
                    <Link href={`/admissions/enquiries/${e.id}`}>
                      <strong>{e.childName}</strong>
                    </Link>
                    <small className="muted">{e.guardianName}</small>
                    <Contact phone={e.guardianPhone} />
                  </div>
                ))}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
