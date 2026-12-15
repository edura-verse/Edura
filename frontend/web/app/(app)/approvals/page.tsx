import Link from 'next/link';
import { forbidden } from 'next/navigation';
import { fmtDate, pkr } from '../../../lib/format';
import { apiGet, requireSession } from '../../../lib/session';
import { PageHead, Pill, Table } from '../ui';
import { permLabel, STATUS_TONE, STATUS_WORD } from './labels';

export const metadata = { title: 'Approvals' };

interface Item {
  id: string;
  kindTitle: string;
  summary: string;
  amountMinor: number | null;
  status: string;
  currentStep: number;
  stepCount: number;
  waitingFor: string | null;
  requester: string;
  createdAt: string;
  decidedAt: string | null;
}
interface Page {
  items: Item[];
  page: number;
  pageSize: number;
  total: number;
}
type SP = {
  view?: string;
  status?: string;
  q?: string;
  page?: string;
  pageSize?: string;
  sort?: string;
};

const VIEWS = [
  ['queue', 'To decide'],
  ['mine', 'My requests'],
  ['history', 'History'],
] as const;

export default async function Approvals({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requireSession();
  // Students and guardians have no approvals; the API refuses them nothing, so the page does.
  if (s.roles.some((r) => r === 'student' || r === 'guardian')) forbidden();
  const sp = await searchParams;
  const view = VIEWS.some(([v]) => v === sp.view) ? (sp.view as string) : 'queue';
  const status = view === 'queue' ? '' : (sp.status ?? '');
  const query = new URLSearchParams({
    view,
    page: sp.page ?? '1',
    pageSize: sp.pageSize ?? '25',
    ...(sp.sort ? { sort: sp.sort } : {}),
    ...(sp.q ? { q: sp.q } : {}),
    ...(status ? { status } : {}),
  });
  const data = await apiGet<Page>(`/approvals?${query}`);
  return (
    <div className="stack">
      <PageHead
        title="Approvals"
        sub="Requests that need a decision, the ones you asked for, and what was decided before."
        actions={
          <Link className="btn secondary" href="/approvals/delegations">
            While I am away
          </Link>
        }
      />
      <nav className="seg" aria-label="Approvals">
        {VIEWS.map(([v, label]) => (
          <Link
            key={v}
            href={`/approvals?view=${v}`}
            aria-current={v === view ? 'page' : undefined}
          >
            {label}
          </Link>
        ))}
      </nav>
      {data === null ? (
        <p role="alert" className="alert">
          Could not load the approvals. Try again in a moment.
        </p>
      ) : (
        <Table
          rows={data.items}
          id={(r) => r.id}
          empty={
            view === 'queue'
              ? 'Nothing is waiting for your decision.'
              : view === 'mine'
                ? 'You have not asked for any approval yet.'
                : 'Nothing has been decided yet.'
          }
          server={{
            total: data.total,
            page: data.page,
            pageSize: data.pageSize,
            sort: sp.sort,
            q: sp.q,
            path: '/approvals',
            params: { view },
            exportPath: '/api/approvals',
            filters:
              view === 'queue'
                ? undefined
                : [
                    {
                      name: 'status',
                      label: 'Status',
                      value: status,
                      options: (view === 'mine'
                        ? ['pending', 'approved', 'rejected', 'cancelled']
                        : ['approved', 'rejected', 'cancelled']
                      ).map((v) => ({ value: v, label: STATUS_WORD[v] ?? v })),
                    },
                  ],
          }}
          cols={[
            {
              h: 'Request',
              sort: 'createdAt',
              r: (r) => (
                <span className="cell-stack">
                  <Link href={`/approvals/${r.id}`}>{r.summary}</Link>
                  <small>{r.kindTitle}</small>
                </span>
              ),
            },
            {
              h: 'Amount',
              sort: 'amount',
              right: true,
              r: (r) => (r.amountMinor === null ? '' : pkr(r.amountMinor)),
            },
            {
              h: 'Status',
              sort: 'status',
              r: (r) => (
                <span className="cell-stack">
                  <Pill tone={STATUS_TONE[r.status]}>{STATUS_WORD[r.status] ?? r.status}</Pill>
                  {r.waitingFor && (
                    <small>
                      Step {r.currentStep + 1} of {r.stepCount}: {permLabel(r.waitingFor)}
                    </small>
                  )}
                </span>
              ),
            },
            { h: 'Asked by', r: (r) => r.requester },
            {
              h: view === 'history' ? 'Decided' : 'Asked',
              r: (r) => fmtDate(view === 'history' ? r.decidedAt : r.createdAt),
            },
          ]}
        />
      )}
    </div>
  );
}
