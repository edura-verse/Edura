import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import { apiGet } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { requireHr, UpgradeNotice } from '../hr-ui';

export const metadata = { title: 'Appraisal Cycles' };

interface C {
  id: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  total: number;
  completed: number;
}
const TONE: Record<string, 'ok' | 'warn' | undefined> = { open: 'warn', closed: 'ok' };

export default async function Cycles() {
  const s = await requireHr('appraisals:manage');
  if (!s) return <UpgradeNotice what="Appraisals" />;
  const rows = (await apiGet<C[]>('/appraisals/cycles')) ?? [];
  return (
    <div className="stack">
      <PageHead
        title="Appraisal Cycles"
        sub="A cycle has a period, weighted criteria and a reviewer for each person. Scores are calculated by Edura from the ratings; nothing is scored automatically."
        actions={
          <Link className="btn" href="/hr/appraisals/new">
            New cycle
          </Link>
        }
      />
      <Table
        rows={rows}
        id={(c) => c.id}
        empty="No appraisal cycles yet."
        cols={[
          { h: 'Cycle', r: (c) => <Link href={`/hr/appraisals/${c.id}`}>{c.name}</Link> },
          { h: 'Period', r: (c) => `${fmtDate(c.periodStart)} to ${fmtDate(c.periodEnd)}` },
          { h: 'Status', r: (c) => <Pill tone={TONE[c.status]}>{c.status}</Pill> },
          {
            h: 'Completed',
            r: (c) => (c.status === 'draft' ? '—' : `${c.completed} of ${c.total}`),
          },
        ]}
      />
    </div>
  );
}
