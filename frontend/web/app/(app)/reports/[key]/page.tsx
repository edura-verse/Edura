import Link from 'next/link';
import { notFound } from 'next/navigation';
import { fmtDate } from '../../../../lib/format';
import { apiClasses, apiGet, requireSession } from '../../../../lib/session';
import { DateInput } from '../../../date-input';
import { PageHead, Table } from '../../ui';
import { type Cell, type Column, show } from '../format';

interface View {
  key: string;
  title: string;
  description: string;
  filters: string[];
  formats: string[];
  columns: Column[];
  applied: { from: string; to: string; campusId: string | null; classId: string | null };
  total: number;
  page: number;
  pageSize: number;
  rows: Cell[][];
  totals: Cell[] | null;
}
const FORMAT_LABEL: Record<string, string> = { csv: 'CSV', xlsx: 'Excel', pdf: 'PDF' };

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  return { title: `Report: ${(await params).key.replace(/-/g, ' ')}` };
}

/** os-s10: one report, with the common filters and the three download formats. */
export default async function ReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<{
    from?: string;
    to?: string;
    campusId?: string;
    classId?: string;
    page?: string;
  }>;
}) {
  const s = await requireSession();
  const { key } = await params;
  const sp = await searchParams;
  const filter = Object.entries(sp).filter(([k, v]) => v && k !== 'page') as [string, string][];
  const page = Math.max(1, Number(sp.page) || 1);
  const r = await apiGet<View>(
    `/reports/${encodeURIComponent(key)}?${new URLSearchParams([...filter, ['page', String(page)]])}`,
  );
  if (!r) notFound();
  const classes = r.filters.includes('class') ? ((await apiClasses()) ?? []) : [];
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  const link = (p: number) =>
    `/reports/${key}?${new URLSearchParams([...filter, ['page', String(p)]])}`;
  const schedule = new URLSearchParams([
    ['report', key],
    ...filter.filter(([k]) => k === 'classId'),
  ]);
  return (
    <div className="stack">
      <PageHead
        title={r.title}
        sub={r.description}
        actions={
          <>
            {r.formats.map((f) => (
              <a
                key={f}
                className="btn secondary"
                href={`/api/reports/${encodeURIComponent(key)}/export?${new URLSearchParams([...filter, ['format', f]])}`}
              >
                {FORMAT_LABEL[f] ?? f}
              </a>
            ))}
            <Link className="btn" href={`/reports/scheduled/new?${schedule}`}>
              Schedule this report
            </Link>
          </>
        }
      />
      {r.filters.length > 0 && (
        <form method="get" className="inline-form form card card-body">
          {r.filters.includes('dateRange') && (
            <>
              <label>
                From
                <DateInput name="from" defaultValue={r.applied.from} />
              </label>
              <label>
                To
                <DateInput name="to" defaultValue={r.applied.to} />
              </label>
            </>
          )}
          {r.filters.includes('campus') && s.campuses.length > 1 && (
            <label>
              Campus
              <select name="campusId" defaultValue={r.applied.campusId ?? ''}>
                <option value="">{s.orgLevel ? 'All campuses' : 'Current campus'}</option>
                {s.campuses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {r.filters.includes('class') && (
            <label>
              Class
              <select name="classId" defaultValue={r.applied.classId ?? ''}>
                <option value="">All classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button className="btn" type="submit">
            Show report
          </button>
        </form>
      )}
      {r.filters.includes('dateRange') && (
        <p className="hint">
          {fmtDate(r.applied.from)} to {fmtDate(r.applied.to)} (Pakistan time). {r.total} row
          {r.total === 1 ? '' : 's'}.
        </p>
      )}
      <Table
        rows={r.rows.map((cells, i) => ({ cells, i }))}
        id={(x) => String(x.i)}
        empty="Nothing to show for these filters."
        cols={r.columns.map((c, n) => ({
          h: c.label,
          right: c.type === 'money' || c.type === 'int' || c.type === 'percent',
          r: (x: { cells: Cell[] }) => show(c.type, x.cells[n] ?? null),
        }))}
      />
      {r.totals && r.rows.length > 0 && (
        <p>
          <strong>Totals:</strong>{' '}
          {r.columns
            .map((c, n) => ({ c, v: r.totals?.[n] ?? null }))
            .filter(({ v }) => v !== null && v !== '')
            .map(({ c, v }) => `${c.label} ${show(c.type, v)}`)
            .join(' · ')}
        </p>
      )}
      {pages > 1 && (
        <p className="row">
          {page > 1 && (
            <Link className="btn small secondary" href={link(page - 1)}>
              Previous
            </Link>
          )}
          <span>
            Page {page} of {pages}
          </span>
          {page < pages && (
            <Link className="btn small secondary" href={link(page + 1)}>
              Next
            </Link>
          )}
        </p>
      )}
    </div>
  );
}
