import Link from 'next/link';
import { fmtDate } from '../../../lib/format';
import { apiGet, requirePermission } from '../../../lib/session';
import { DateInput } from '../../date-input';
import { Card, PageHead, Stat, Table } from '../ui';
import styles from './admissions.module.css';
import { bps } from './ui';

export const metadata = { title: 'Admissions' };

interface Dash {
  from: string;
  to: string;
  today: string;
  totals: {
    enquiries: number;
    open: number;
    approved: number;
    enrolled: number;
    lost: number;
    conversionBps: number;
    overdueFollowUps: number;
    dueToday: number;
  };
  bySource: { source: string; total: number; enrolled: number; conversionBps: number }[];
  byCampus: {
    campusId: string;
    name: string;
    total: number;
    enrolled: number;
    conversionBps: number;
  }[];
  byStage: { id: string; name: string; kind: string; count: number }[];
  officers: {
    userId: string | null;
    name: string;
    owned: number;
    enrolled: number;
    overdue: number;
    conversionBps: number;
  }[];
  trend: { month: string; enquiries: number; enrolled: number }[];
}

export default async function AdmissionsDashboard({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; campus?: string }>;
}) {
  const session = await requirePermission('admissions:read');
  const q = await searchParams;
  const qs = new URLSearchParams(
    Object.entries(q).filter(([, v]) => typeof v === 'string' && v) as [string, string][],
  ).toString();
  const d = await apiGet<Dash>(`/admissions/dashboard${qs ? `?${qs}` : ''}`);
  if (!d)
    return (
      <div className="stack">
        <PageHead title="Admissions" />
        <p className="empty-state card">
          The dashboard could not be loaded. Check the dates and try again.
        </p>
      </div>
    );
  const maxTrend = Math.max(1, ...d.trend.map((m) => m.enquiries));
  return (
    <div className="stack">
      <PageHead
        title="Admissions"
        sub="Enquiries from first contact to enrolment: where they come from, who follows them up and how many become students."
        actions={
          session.permissions.includes('admissions:manage') && (
            <Link className="btn" href="/admissions/enquiries/new">
              Add enquiry
            </Link>
          )
        }
      />
      <form className="form card card-body" method="get">
        <div className={`row wrap ${styles.filters}`}>
          <label>
            From
            <DateInput name="from" defaultValue={d.from} />
          </label>
          <label>
            To
            <DateInput name="to" defaultValue={d.to} />
          </label>
          {session.campuses.length > 1 && (
            <label>
              Campus
              <select name="campus" defaultValue={q.campus ?? ''}>
                <option value="">All campuses</option>
                {session.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button type="submit" className="btn secondary">
            Show
          </button>
        </div>
      </form>
      <dl className="stats">
        <Stat
          label={`Enquiries, ${fmtDate(d.from)} to ${fmtDate(d.to)}`}
          value={d.totals.enquiries}
          icon="clipboard"
          hue="blue"
        />
        <Stat label="Still open" value={d.totals.open} icon="students" hue="teal" />
        <Stat
          label="Approved, not yet enrolled"
          value={d.totals.approved}
          icon="check"
          hue="yellow"
        />
        <Stat label="Enrolled" value={d.totals.enrolled} icon="cap" hue="green" />
        <Stat
          label="Conversion to enrolled"
          value={bps(d.totals.conversionBps)}
          icon="chart"
          hue="blue"
        />
        <Stat label="Follow-ups overdue" value={d.totals.overdueFollowUps} icon="bell" hue="red" />
        <Stat label="Follow-ups due today" value={d.totals.dueToday} icon="calendar" hue="orange" />
      </dl>
      <Card title="Enquiries by month (last 12 months)">
        <div className="bars">
          {d.trend.map((m) => (
            <div key={m.month} style={{ gridTemplateColumns: '110px 1fr max-content' }}>
              <span>{m.month}</span>
              <span className="progress">
                <span style={{ width: `${(100 * m.enquiries) / maxTrend}%` }} />
              </span>
              <strong style={{ whiteSpace: 'nowrap' }}>
                {m.enquiries} enquiries · {m.enrolled} enrolled
              </strong>
            </div>
          ))}
        </div>
      </Card>
      <h2>Where enquiries come from</h2>
      <Table
        rows={d.bySource}
        id={(r) => r.source}
        empty="No enquiries in this period."
        cols={[
          { h: 'Source', r: (r) => r.source },
          { h: 'Enquiries', r: (r) => r.total },
          { h: 'Enrolled', r: (r) => r.enrolled },
          { h: 'Conversion', r: (r) => bps(r.conversionBps) },
        ]}
      />
      {d.byCampus.length > 1 && (
        <>
          <h2>By campus</h2>
          <Table
            rows={d.byCampus}
            id={(r) => r.campusId}
            empty="No enquiries."
            cols={[
              { h: 'Campus', r: (r) => r.name },
              { h: 'Enquiries', r: (r) => r.total },
              { h: 'Enrolled', r: (r) => r.enrolled },
              { h: 'Conversion', r: (r) => bps(r.conversionBps) },
            ]}
          />
        </>
      )}
      <h2>Where they are now</h2>
      <Table
        rows={d.byStage}
        id={(r) => r.id}
        empty="No stages."
        cols={[
          { h: 'Stage', r: (r) => r.name },
          { h: 'Enquiries', r: (r) => r.count },
        ]}
      />
      <h2>Officers</h2>
      <Table
        rows={d.officers}
        id={(r) => r.userId ?? 'none'}
        empty="No enquiries in this period."
        cols={[
          { h: 'Officer', r: (r) => r.name },
          { h: 'Enquiries owned', r: (r) => r.owned },
          { h: 'Enrolled', r: (r) => r.enrolled },
          { h: 'Conversion', r: (r) => bps(r.conversionBps) },
          { h: 'Overdue follow-ups', r: (r) => r.overdue },
        ]}
      />
    </div>
  );
}
