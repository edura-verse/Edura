import { fmtDateTime } from '../../../../lib/format';
import { apiGet, requirePermission } from '../../../../lib/session';
import { ActionButton } from '../../kit';
import { PageHead, Pill, Table } from '../../ui';

export const metadata = { title: 'Background Tasks' };

interface Job {
  id: string;
  title: string;
  status: string;
  attempts: number;
  maxAttempts: number;
  runAt: string;
  lastError: string | null;
  finishedAt: string | null;
  campus: string | null;
}
interface Page {
  items: Job[];
  page: number;
  pageSize: number;
  total: number;
  counts: Record<string, number>;
}
type SP = { status?: string; q?: string; page?: string; pageSize?: string; sort?: string };

const STATUS = [
  ['attention', 'Needs attention'],
  ['all', 'Everything'],
  ['queued', 'Waiting to run'],
  ['running', 'Running'],
  ['done', 'Done'],
  ['failed', 'Failed, will try again'],
  ['dead', 'Gave up'],
] as const;
const WORD: Record<string, string> = {
  queued: 'Waiting',
  running: 'Running',
  done: 'Done',
  failed: 'Failed, will retry',
  dead: 'Gave up',
};
const TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  done: 'ok',
  failed: 'warn',
  dead: 'danger',
};

export default async function BackgroundTasks({ searchParams }: { searchParams: Promise<SP> }) {
  await requirePermission('settings:manage');
  const sp = await searchParams;
  // An empty choice = what needs attention (the default view); "all" is its own choice.
  const status = STATUS.some(([v]) => v === sp.status) ? (sp.status as string) : 'attention';
  const query = new URLSearchParams({
    status,
    page: sp.page ?? '1',
    pageSize: sp.pageSize ?? '25',
    ...(sp.sort ? { sort: sp.sort } : {}),
    ...(sp.q ? { q: sp.q } : {}),
  });
  const data = await apiGet<Page>(`/jobs?${query}`);
  return (
    <div className="stack">
      <PageHead
        title="Background Tasks"
        sub="Work Edura does on its own, such as sending reminders and reports. A task that fails is tried again by itself; one that gives up shows here so you can try it again yourself."
      />
      {data === null ? (
        <p role="alert" className="alert">
          Could not load the tasks. Try again in a moment.
        </p>
      ) : (
        <Table
          rows={data.items}
          id={(j) => j.id}
          empty="Everything ran as it should."
          server={{
            total: data.total,
            page: data.page,
            pageSize: data.pageSize,
            sort: sp.sort,
            q: sp.q,
            path: '/admin/background-tasks',
            filters: [
              {
                name: 'status',
                label: 'Show',
                value: status === 'attention' ? '' : status,
                allLabel: `Needs attention (${(data.counts.failed ?? 0) + (data.counts.dead ?? 0)})`,
                options: STATUS.filter(([v]) => v !== 'attention').map(([value, label]) => ({
                  value,
                  label,
                })),
              },
            ],
          }}
          cols={[
            { h: 'Task', sort: 'kind', r: (j) => j.title },
            {
              h: 'Status',
              sort: 'status',
              r: (j) => (
                <span className="cell-stack">
                  <Pill tone={TONE[j.status]}>{WORD[j.status] ?? j.status}</Pill>
                  {j.lastError && <small>{j.lastError}</small>}
                </span>
              ),
            },
            {
              h: 'Tries',
              sort: 'attempts',
              right: true,
              r: (j) => `${j.attempts} of ${j.maxAttempts}`,
            },
            { h: 'Next / last run', sort: 'runAt', r: (j) => fmtDateTime(j.runAt) },
            {
              h: '',
              r: (j) =>
                j.status === 'failed' || j.status === 'dead' ? (
                  <ActionButton label="Try again" endpoint={`/jobs/${j.id}/retry`} />
                ) : null,
            },
          ]}
        />
      )}
    </div>
  );
}
