import Link from 'next/link';
import { fmtDate } from '../../../lib/format';
import { apiGet, hasFeature, isFamily, requireSession } from '../../../lib/session';
import { scoreText, UpgradeNotice } from '../hr/hr-ui';
import { PageHead, Pill, Table } from '../ui';

export const metadata = { title: 'My Appraisals' };

interface Mine {
  id: string;
  cycleName: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  cycleStatus: string;
  scoreBps: number | null;
}
interface Queue {
  id: string;
  name: string;
  cycleName: string;
  status: string;
}
const STATUS: Record<string, string> = {
  self_pending: 'Your self-assessment is due',
  review_pending: 'With your reviewer',
  completed: 'Complete',
};

export default async function MyAppraisals() {
  const s = await requireSession();
  if (isFamily(s)) return <p className="empty-state">Appraisals are for staff.</p>;
  if (!hasFeature(s, 'hr')) return <UpgradeNotice what="Appraisals" />;
  const [mine, queue] = await Promise.all([
    apiGet<Mine[]>('/me/appraisals'),
    apiGet<Queue[]>('/appraisals/review'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title="My Appraisals"
        sub="Rate yourself against each criterion, with evidence. Your reviewer then adds their own ratings."
      />
      <Table
        rows={mine ?? []}
        id={(a) => a.id}
        empty="You have no appraisals yet. They appear here when HR opens an appraisal cycle."
        cols={[
          {
            h: 'Cycle',
            r: (a) => (
              <span className="cell-stack">
                <Link href={`/appraisals/${a.id}`}>{a.cycleName}</Link>
                <small>
                  {fmtDate(a.periodStart)} to {fmtDate(a.periodEnd)}
                </small>
              </span>
            ),
          },
          {
            h: 'Progress',
            r: (a) => (
              <Pill tone={a.status === 'completed' ? 'ok' : 'warn'}>
                {a.cycleStatus === 'closed' && a.status !== 'completed'
                  ? 'Closed, not completed'
                  : (STATUS[a.status] ?? a.status)}
              </Pill>
            ),
          },
          { h: 'Score', r: (a) => scoreText(a.scoreBps) },
        ]}
      />
      {(queue ?? []).length > 0 && (
        <>
          <h2>To review</h2>
          <Table
            rows={queue ?? []}
            id={(q) => q.id}
            empty=""
            cols={[
              { h: 'Person', r: (q) => <Link href={`/appraisals/review/${q.id}`}>{q.name}</Link> },
              { h: 'Cycle', r: (q) => q.cycleName },
              {
                h: 'Progress',
                r: (q) =>
                  q.status === 'review_pending'
                    ? 'Ready for your review'
                    : 'Waiting for their self-assessment',
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
