import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon } from '../icons';

/**
 * Server-side list mode for `Table` (spec 4.7). Everything is plain links and a GET form, so it works
 * in a server component with no client JavaScript: the page reads `searchParams`, asks the API for
 * `?page&pageSize&sort&q&<filters>`, and passes the answer and the current values in `server`.
 */
export interface TableFilter {
  /** Query-string name, e.g. "status". */
  name: string;
  label: string;
  options: { value: string; label: string }[];
  /** The current value ("" = all). */
  value?: string;
  /** What the empty choice says (default "All"): e.g. "Needs attention" when empty is a page's default view. */
  allLabel?: string;
}

export interface TableServer {
  /** Rows matching the filters across all pages (the API's `total`). */
  total: number;
  page: number;
  pageSize: number;
  /** The current sort: "createdAt" or "-createdAt" (the API's sort syntax). */
  sort?: string;
  /** The current search text. */
  q?: string;
  /** This page's own path, e.g. "/approvals". */
  path: string;
  /** Other query parameters to keep on every link (e.g. { view: 'queue' }). */
  params?: Record<string, string | undefined>;
  filters?: TableFilter[];
  /** The API list URL for exports, e.g. "/api/approvals". Shows the Export menu when set. */
  exportPath?: string;
  /** Page sizes offered. Default 10, 25, 50, 100. */
  pageSizes?: number[];
  /** Shown instead of the table: false = no search box. */
  search?: boolean;
}

type Params = Record<string, string | number | undefined | null>;

/** `/path?a=1&b=2`, leaving out empty values. */
export function hrefOf(path: string, params: Params): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params))
    if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/** The query that reproduces this view of the list (used by links and by the export). */
const viewParams = (s: TableServer): Params => ({
  ...s.params,
  q: s.q,
  sort: s.sort,
  pageSize: s.pageSize,
  ...Object.fromEntries((s.filters ?? []).map((f) => [f.name, f.value])),
});

/** Clicking a sorted column flips its direction; a new column starts ascending. */
const nextSort = (current: string | undefined, key: string) => (current === key ? `-${key}` : key);

export function SortHeader({
  label,
  sortKey,
  server,
}: {
  label: string;
  sortKey: string;
  server: TableServer;
}) {
  const active = server.sort?.replace(/^-/, '') === sortKey;
  const desc = server.sort === `-${sortKey}`;
  return (
    <Link
      className={active ? 'sort-link on' : 'sort-link'}
      href={hrefOf(server.path, {
        ...viewParams(server),
        sort: nextSort(server.sort, sortKey),
        page: undefined,
      })}
      aria-label={`Sort by ${label}${active ? (desc ? ', now descending' : ', now ascending') : ''}`}
    >
      {label}
      <span aria-hidden="true" className="sort-mark">
        {active ? (desc ? '▼' : '▲') : '↕'}
      </span>
    </Link>
  );
}

export const ariaSort = (sortKey: string | undefined, server: TableServer | undefined) =>
  server && sortKey && server.sort?.replace(/^-/, '') === sortKey
    ? server.sort?.startsWith('-')
      ? ('descending' as const)
      : ('ascending' as const)
    : undefined;

export function FilterBar({ server }: { server: TableServer }) {
  const keep = { ...server.params, sort: server.sort, pageSize: server.pageSize };
  const active = Boolean(server.q) || (server.filters ?? []).some((f) => f.value);
  return (
    <form
      className="toolbar table-filters"
      method="get"
      action={server.path}
      aria-label="Filter the list"
    >
      {Object.entries(keep).map(([k, v]) =>
        v === undefined || v === '' ? null : (
          <input key={k} type="hidden" name={k} value={String(v)} />
        ),
      )}
      {server.search !== false && (
        <label className="search">
          <Icon name="search" size={18} />
          <input
            type="search"
            name="q"
            defaultValue={server.q ?? ''}
            placeholder="Search this list"
            aria-label="Search this list"
          />
        </label>
      )}
      {(server.filters ?? []).map((f) => (
        <label key={f.name} className="filter">
          <span>{f.label}</span>
          <select name={f.name} defaultValue={f.value ?? ''}>
            <option value="">{f.allLabel ?? 'All'}</option>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      ))}
      <span className="row">
        <button className="btn small secondary" type="submit">
          Apply
        </button>
        {active && (
          <Link
            className="btn small ghost"
            href={hrefOf(server.path, {
              ...server.params,
              sort: server.sort,
              pageSize: server.pageSize,
            })}
          >
            Clear
          </Link>
        )}
        {server.exportPath && <ExportMenu server={server} />}
      </span>
    </form>
  );
}

/** CSV and XLSX of everything the filters match (not just this page): the API builds the file. */
export function ExportMenu({ server }: { server: TableServer }) {
  if (!server.exportPath) return null;
  const base = { ...viewParams(server), page: undefined, pageSize: undefined };
  return (
    <details className="export-menu">
      <summary className="btn small secondary">Export</summary>
      <div className="export-pop">
        <a href={hrefOf(server.exportPath, { ...base, format: 'csv' })} download>
          CSV (opens in Excel)
        </a>
        <a href={hrefOf(server.exportPath, { ...base, format: 'xlsx' })} download>
          Excel workbook (.xlsx)
        </a>
        <small className="muted">Everything the filters match, up to 10,000 rows.</small>
      </div>
    </details>
  );
}

export function Pager({ server }: { server: TableServer }) {
  const pages = Math.max(1, Math.ceil(server.total / server.pageSize));
  const from = server.total ? (server.page - 1) * server.pageSize + 1 : 0;
  const to = Math.min(server.total, server.page * server.pageSize);
  const go = (page: number) =>
    hrefOf(server.path, { ...viewParams(server), page: page > 1 ? page : undefined });
  const sizes = server.pageSizes ?? [10, 25, 50, 100];
  return (
    <nav className="toolbar foot pager" aria-label="Pages">
      <span className="muted" aria-live="polite">
        {server.total ? `${from}–${to} of ${server.total}` : '0 results'}
      </span>
      <span className="row">
        <form method="get" action={server.path} className="page-size">
          {Object.entries({ ...viewParams(server), pageSize: undefined, page: undefined }).map(
            ([k, v]) =>
              v === undefined || v === '' ? null : (
                <input key={k} type="hidden" name={k} value={String(v)} />
              ),
          )}
          <label>
            <span>Rows per page</span>
            <select name="pageSize" defaultValue={String(server.pageSize)}>
              {(sizes.includes(server.pageSize)
                ? sizes
                : [...sizes, server.pageSize].sort((a, b) => a - b)
              ).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <button className="btn small ghost" type="submit">
            Set
          </button>
        </form>
        {server.page > 1 ? (
          <Link className="btn small secondary" href={go(server.page - 1)} rel="prev">
            Previous
          </Link>
        ) : (
          <span className="btn small secondary disabled" aria-disabled="true">
            Previous
          </span>
        )}
        <span>
          Page {Math.min(server.page, pages)} of {pages}
        </span>
        {server.page < pages ? (
          <Link className="btn small secondary" href={go(server.page + 1)} rel="next">
            Next
          </Link>
        ) : (
          <span className="btn small secondary disabled" aria-disabled="true">
            Next
          </span>
        )}
      </span>
    </nav>
  );
}

/** Grey placeholder rows while a list loads: put it in a route's loading.tsx, or pass `loading` to Table. */
const slots = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

export function TableSkeleton({
  cols = 5,
  rows = 6,
  label = 'Loading the list',
}: {
  cols?: number;
  rows?: number;
  label?: string;
}) {
  const heads = slots(cols, 'h');
  const lines = slots(rows, 'r');
  return (
    <section className="card" aria-busy="true" aria-live="polite">
      <p className="sr-only">{label}</p>
      <div className="table-wrap">
        <table className="table skeleton-table" aria-hidden="true">
          <thead>
            <tr>
              {heads.map((h) => (
                <th key={h}>
                  <span className="skeleton-bar short" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((r) => (
              <tr key={r}>
                {heads.map((h, c) => (
                  <td key={`${r}${h}`}>
                    <span className={c === 0 ? 'skeleton-bar' : 'skeleton-bar short'} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ServerShell({
  server,
  children,
  empty,
}: {
  server: TableServer;
  children: ReactNode;
  empty?: string;
}) {
  const filtered = Boolean(server.q) || (server.filters ?? []).some((f) => f.value);
  return (
    <section className="card">
      <FilterBar server={server} />
      {server.total === 0 ? (
        <p className="empty-state" role="status">
          {filtered ? 'Nothing matches these filters.' : (empty ?? 'Nothing here yet.')}
        </p>
      ) : (
        children
      )}
      <Pager server={server} />
    </section>
  );
}
