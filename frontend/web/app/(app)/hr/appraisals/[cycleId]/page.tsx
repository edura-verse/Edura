import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../../lib/format';
import { apiGet } from '../../../../../lib/session';
import { ActionButton, DataForm } from '../../../kit';
import { PageHead, Pill, Table } from '../../../ui';
import { requireHr, scoreText, UpgradeNotice } from '../../hr-ui';
import { CycleForm } from '../cycle-form';

export const metadata = { title: 'Appraisal cycle' };

interface Cycle {
  id: string;
  name: string;
  periodStart: string;
  periodEnd: string;
  status: string;
  criteria: { id: string; name: string; description: string | null; weightBps: number }[];
  appraisals: {
    id: string;
    staffUserId: string;
    name: string;
    reviewerUserId: string | null;
    reviewer: string | null;
    status: string;
    scoreBps: number | null;
  }[];
}
const STATUS: Record<string, string> = {
  self_pending: 'Waiting for self-assessment',
  review_pending: 'Waiting for review',
  completed: 'Complete',
};

export default async function CycleDetail({ params }: { params: Promise<{ cycleId: string }> }) {
  const { cycleId } = await params;
  const s = await requireHr('appraisals:manage');
  if (!s) return <UpgradeNotice what="Appraisals" />;
  const c = await apiGet<Cycle>(`/appraisals/cycles/${cycleId}`);
  if (!c) notFound();
  const staff = (await apiGet<{ userId: string; name: string }[]>('/people/staff')) ?? [];
  const base = `/appraisals/cycles/${c.id}`;
  return (
    <div className="stack">
      <PageHead
        title={c.name}
        sub={`${fmtDate(c.periodStart)} to ${fmtDate(c.periodEnd)}`}
        actions={
          <>
            <Pill tone={c.status === 'open' ? 'warn' : c.status === 'closed' ? 'ok' : undefined}>
              {c.status}
            </Pill>
            {c.status === 'open' && (
              <ActionButton
                label="Close cycle"
                endpoint={`${base}/close`}
                confirm="Close this cycle? Every appraisal in it is locked and can no longer change."
              />
            )}
            {c.status === 'draft' && (
              <ActionButton
                label="Delete draft"
                tone="danger"
                method="DELETE"
                endpoint={base}
                confirm="Delete this draft cycle?"
                redirectTo="/hr/appraisals"
              />
            )}
          </>
        }
      />
      <Table
        title="Criteria"
        unit={['criterion', 'criteria']}
        rows={c.criteria}
        id={(x) => x.id}
        empty="No criteria."
        cols={[
          { h: 'Criterion', r: (x) => x.name },
          { h: 'What it covers', r: (x) => x.description ?? '—' },
          { h: 'Weight', r: (x) => `${x.weightBps / 100}%` },
        ]}
      />
      {c.status === 'draft' && (
        <>
          <h2>Change the cycle</h2>
          <CycleForm
            cycleId={c.id}
            initial={{
              name: c.name,
              periodStart: c.periodStart,
              periodEnd: c.periodEnd,
              criteria: c.criteria.map((x) => ({
                name: x.name,
                description: x.description ?? '',
                weight: String(x.weightBps / 100),
              })),
            }}
          />
          <h2>Open the cycle</h2>
          <p className="hint">
            Everyone on staff gets an appraisal to fill in. The reviewer is the person's manager
            (set under their HR record); choose a default reviewer for everyone without one.
          </p>
          <DataForm
            endpoint={`${base}/open`}
            submit="Open cycle"
            reset={false}
            fields={[
              {
                name: 'defaultReviewerUserId',
                label: 'Default reviewer',
                type: 'select',
                options: [
                  { value: '', label: 'None: I will assign reviewers myself' },
                  ...staff.map((x) => ({ value: x.userId, label: x.name })),
                ],
              },
            ]}
          />
        </>
      )}
      {c.status !== 'draft' && (
        <>
          <Table
            title="People"
            unit={['person', 'people']}
            rows={c.appraisals}
            id={(a) => a.id}
            empty="Nobody is in this cycle."
            cols={[
              { h: 'Person', r: (a) => <Link href={`/appraisals/review/${a.id}`}>{a.name}</Link> },
              { h: 'Reviewer', r: (a) => a.reviewer ?? 'Not assigned' },
              { h: 'Progress', r: (a) => STATUS[a.status] ?? a.status },
              { h: 'Score', r: (a) => scoreText(a.scoreBps) },
              {
                h: '',
                right: true,
                r: (a) =>
                  c.status === 'open' && a.status !== 'completed' ? (
                    <DataForm
                      inline
                      method="PUT"
                      endpoint={`/appraisals/${a.id}/reviewer`}
                      submit="Set reviewer"
                      reset={false}
                      fields={[
                        {
                          name: 'reviewerUserId',
                          label: 'Reviewer',
                          type: 'select',
                          required: true,
                          defaultValue: a.reviewerUserId ?? '',
                          options: [
                            { value: '', label: 'Choose' },
                            ...staff
                              .filter((x) => x.userId !== a.staffUserId)
                              .map((x) => ({ value: x.userId, label: x.name })),
                          ],
                        },
                      ]}
                    />
                  ) : null,
              },
            ]}
          />
        </>
      )}
    </div>
  );
}
