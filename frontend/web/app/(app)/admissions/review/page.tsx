import { apiGet, requirePermission } from '../../../../lib/session';
import { PageHead, Pill, Table } from '../../ui';
import { bps, ChildLink, type Enquiry, StagePill } from '../ui';

export const metadata = { title: 'Application Review' };

type Row = Enquiry & {
  assessmentResult: string;
  assessmentPercentBps: number | null;
  assessmentOn: string;
};
const RESULT: Record<string, [string, 'ok' | 'warn' | 'danger' | undefined]> = {
  pass: ['Passed', 'ok'],
  waitlist: ['Waitlisted', 'warn'],
  fail: ['Did not pass', 'danger'],
  pending: ['Result not in yet', undefined],
};

export default async function ReviewPage() {
  await requirePermission('admissions:read');
  const rows = await apiGet<Row[]>('/admissions/review');
  return (
    <div className="stack">
      <PageHead
        title="Application Review"
        sub="Enquiries with an assessment result, and decisions waiting for approval. Open one to approve, reject or enrol."
      />
      {!rows ? (
        <p className="empty-state card">The queue could not be loaded.</p>
      ) : (
        <Table
          rows={rows}
          id={(r) => r.id}
          empty="Nothing to review right now."
          cols={[
            { h: 'Child', r: (r) => <ChildLink e={r} /> },
            { h: 'Wants', r: (r) => r.desiredClass ?? '—' },
            {
              h: 'Assessment',
              r: (r) => {
                const [label, tone] = RESULT[r.assessmentResult] ?? [r.assessmentResult, undefined];
                return (
                  <>
                    <Pill tone={tone}>{label}</Pill>{' '}
                    {r.assessmentPercentBps !== null && bps(r.assessmentPercentBps)}
                  </>
                );
              },
            },
            { h: 'Stage', r: (r) => <StagePill e={r} /> },
            { h: 'Officer', r: (r) => r.ownerName ?? '—' },
          ]}
        />
      )}
    </div>
  );
}
