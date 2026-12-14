import Link from 'next/link';
import { fmtDate } from '../../../lib/format';
import { apiGet } from '../../../lib/session';
import { PageHead, Stat, Table } from '../ui';
import { requireHr, UpgradeNotice } from './hr-ui';

export const metadata = { title: 'HR Dashboard' };

interface Dash {
  counts: { active: number; probation: number; notice: number; exited: number };
  contractsEnding: number;
  probationEnding: number;
  onLeaveToday: number;
  pendingLeave: number;
  openAppraisalCycles: number;
  upcoming: { userId: string; name: string; kind: string; date: string }[];
}
const KIND: Record<string, string> = {
  contract: 'Contract ends',
  probation: 'Probation ends',
  last_day: 'Last working day',
};

export default async function HrDashboard() {
  const s = await requireHr('hr:read');
  if (!s) return <UpgradeNotice what="HR" />;
  const d = await apiGet<Dash>('/hr/dashboard');
  if (!d)
    return <p className="empty-state card">The HR dashboard could not be loaded. Try again.</p>;
  return (
    <div className="stack">
      <PageHead
        title="HR Dashboard"
        sub="Who works here, who is on leave, and what needs a decision."
        actions={
          <Link className="btn" href="/hr/staff">
            Staff directory
          </Link>
        }
      />
      <dl className="stats">
        <Stat label="Active staff" value={d.counts.active} icon="staff" hue="green" />
        <Stat label="On probation" value={d.counts.probation} icon="clipboard" hue="amber" />
        <Stat label="Serving notice" value={d.counts.notice} icon="bell" hue="amber" />
        <Stat label="Left" value={d.counts.exited} icon="logout" hue="blue" />
        <Stat label="On leave today" value={d.onLeaveToday} icon="calendar" hue="blue" />
        <Stat
          label="Leave waiting for a decision"
          value={d.pendingLeave}
          icon="check"
          hue="amber"
        />
        <Stat
          label="Contracts ending in 60 days"
          value={d.contractsEnding}
          icon="clipboard"
          hue="blue"
        />
        <Stat label="Open appraisal cycles" value={d.openAppraisalCycles} icon="star" hue="green" />
      </dl>
      <h2>Coming up</h2>
      <Table
        rows={d.upcoming}
        id={(x) => `${x.userId}-${x.kind}`}
        empty="Nothing is coming up: no contracts or probation periods end soon, and nobody is serving notice."
        cols={[
          {
            h: 'Person',
            r: (x) => <Link href={`/hr/staff/${x.userId}`}>{x.name}</Link>,
          },
          { h: 'What', r: (x) => KIND[x.kind] ?? x.kind },
          { h: 'Date', r: (x) => fmtDate(x.date) },
        ]}
      />
    </div>
  );
}
