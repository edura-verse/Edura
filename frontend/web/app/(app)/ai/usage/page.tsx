import { fmtDate } from '../../../../lib/format';
import { apiGet, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead, Stat, Table } from '../../ui';
import { KIND_LABEL, NotInPlan } from '../ai-bits';

export const metadata = { title: 'Usage Analytics' };

interface Usage {
  monthlyQuota: number;
  used: number;
  days: {
    day: string;
    requests: number;
    cacheHits: number;
    errors: number;
    blocked: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
  }[];
  kinds: { kind: string; requests: number }[];
  people: { userId: string; name: string; made: number; failed: number }[];
}

export default async function UsagePage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const s = await requirePermission('settings:manage');
  const head = (
    <PageHead
      title="Usage Analytics"
      sub="How much the AI tools were used. Counts only: no questions, answers or student information are shown here."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const days = [7, 30, 90].includes(Number((await searchParams).days))
    ? Number((await searchParams).days)
    : 30;
  const u = await apiGet<Usage>(`/ai-tools/usage?days=${days}`);
  if (!u)
    return (
      <div className="stack">
        {head}
        <p className="alert">Could not load the usage.</p>
      </div>
    );
  const spent = u.days.reduce((n, d) => n + d.costUsd, 0);
  return (
    <div className="stack">
      {head}
      <nav className="row" aria-label="Period">
        {[7, 30, 90].map((d) => (
          <a
            key={d}
            className={d === days ? 'btn small' : 'btn small secondary'}
            href={`/ai/usage?days=${d}`}
          >
            Last {d} days
          </a>
        ))}
      </nav>
      <dl className="stats">
        <Stat label="This month" value={`${u.used} of ${u.monthlyQuota}`} icon="chart" />
        <Stat label="Estimated cost" value={`$${spent.toFixed(2)}`} icon="fees" />
        <Stat
          label="Failed requests"
          value={u.days.reduce((n, d) => n + d.errors, 0)}
          icon="shield"
        />
      </dl>
      <h2>By tool</h2>
      <Table
        rows={u.kinds}
        id={(k) => k.kind}
        empty="Nothing used yet."
        cols={[
          { h: 'Tool', r: (k) => KIND_LABEL[k.kind] ?? k.kind },
          { h: 'Requests', r: (k) => k.requests },
        ]}
      />
      <h2>By person</h2>
      <Table
        rows={u.people}
        id={(p) => p.userId}
        empty="Nobody has generated anything in this period."
        cols={[
          { h: 'Name', r: (p) => p.name },
          { h: 'Made', r: (p) => p.made },
          { h: 'Failed', r: (p) => p.failed },
        ]}
      />
      <h2>By day</h2>
      <Table
        rows={[...u.days].reverse()}
        id={(d) => d.day}
        empty="No requests in this period."
        cols={[
          { h: 'Day', r: (d) => fmtDate(d.day) },
          { h: 'Requests', r: (d) => d.requests },
          { h: 'Repeated answers reused', r: (d) => d.cacheHits },
          { h: 'Failed', r: (d) => d.errors },
          { h: 'Refused', r: (d) => d.blocked },
          { h: 'Tokens in / out', r: (d) => `${d.inputTokens} / ${d.outputTokens}` },
          { h: 'Cost', r: (d) => `$${d.costUsd.toFixed(3)}` },
        ]}
      />
    </div>
  );
}
