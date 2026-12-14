import Link from 'next/link';
import { fmtDate } from '../../../../lib/format';
import { apiGet, hasFeature, requirePermission } from '../../../../lib/session';
import { PageHead, Table } from '../../ui';
import { type Generation, KIND_LABEL, NotInPlan, StatusPill } from '../ai-bits';

export const metadata = { title: 'Saved Generations' };

interface Page {
  rows: Generation[];
  total: number;
  page: number;
  pageSize: number;
}

export default async function Saved({
  searchParams,
}: {
  searchParams: Promise<{ kind?: string; status?: string; q?: string; page?: string }>;
}) {
  const s = await requirePermission('ai:use');
  const head = (
    <PageHead
      title="Saved Generations"
      sub="Your own AI drafts. Only you can see them. Open one to edit, print or reuse it."
    />
  );
  if (!hasFeature(s, 'ai_teacher')) return <NotInPlan head={head} />;
  const q = await searchParams;
  const page = Math.max(1, Number(q.page) || 1);
  const qs = new URLSearchParams({ page: String(page), pageSize: '20' });
  for (const k of ['kind', 'status', 'q'] as const) if (q[k]) qs.set(k, q[k] as string);
  const data = await apiGet<Page>(`/ai-tools/generations?${qs}`);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const link = (p: number) => {
    const n = new URLSearchParams(qs);
    n.set('page', String(p));
    n.delete('pageSize');
    return `/ai/generations?${n}`;
  };
  return (
    <div className="stack">
      {head}
      <form className="row card card-body" method="get">
        <label>
          Search
          <input name="q" defaultValue={q.q ?? ''} maxLength={100} placeholder="Title" />
        </label>
        <label>
          Kind
          <select name="kind" defaultValue={q.kind ?? ''}>
            <option value="">All</option>
            {Object.entries(KIND_LABEL).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select name="status" defaultValue={q.status ?? ''}>
            <option value="">All</option>
            <option value="done">Ready</option>
            <option value="queued">In the queue</option>
            <option value="running">Being written</option>
            <option value="failed">Failed</option>
          </select>
        </label>
        <button type="submit" className="btn small">
          Filter
        </button>
      </form>
      <Table
        rows={data?.rows ?? []}
        id={(g) => g.id}
        empty="Nothing saved yet. Start from the AI Dashboard."
        cols={[
          { h: 'Title', r: (g) => <Link href={`/ai/generations/${g.id}`}>{g.title}</Link> },
          { h: 'Kind', r: (g) => g.kindLabel },
          { h: 'Status', r: (g) => <StatusPill status={g.status} /> },
          { h: 'Made', r: (g) => fmtDate(g.createdAt) },
        ]}
      />
      {pages > 1 && (
        <nav className="row" aria-label="Pages">
          {page > 1 && (
            <Link className="btn small secondary" href={link(page - 1)}>
              Previous
            </Link>
          )}
          <span className="muted">
            Page {page} of {pages}
          </span>
          {page < pages && (
            <Link className="btn small secondary" href={link(page + 1)}>
              Next
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
