import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../icons';
import { ariaSort, ServerShell, SortHeader, type TableServer, TableSkeleton } from './table-kit'; // os-s1
import { TableSearch } from './table-search';

/** Server-safe building blocks shared by every module page. */
export function PageHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-head-row">
      <div className="page-head">
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {actions && <div className="row">{actions}</div>}
    </div>
  );
}

export function Stat({
  label,
  value,
  icon,
  hue = 'blue',
}: {
  label: string;
  value: ReactNode;
  icon: IconName;
  hue?: string;
}) {
  return (
    <div className="stat">
      <span className={`stat-icon ${hue}`}>
        <Icon name={icon} />
      </span>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

export interface Col<T> {
  h: string;
  r: (row: T) => ReactNode;
  right?: boolean;
  /** Server mode: the API sort key that makes this column sortable (a header link). os-s1 */
  sort?: string;
}

/**
 * One table for every list. Called with just `cols`, `rows`, `empty` and `id` it is the same small
 * table as ever (with a search box past 5 rows). Pass `server` (see table-kit.tsx) for a list the
 * API pages, sorts and filters: sortable headers, a filter row, a pager and an Export menu, all
 * plain links, so it works in a server component. Pass `loading` for the placeholder rows.
 */
export function Table<T>({
  cols,
  rows,
  empty,
  id,
  server,
  loading,
  title,
  unit,
}: {
  cols: Col<T>[];
  rows: T[];
  empty: string;
  id: (row: T) => string;
  server?: TableServer;
  loading?: boolean;
  /** A heading in the card's top bar, with the row count beside it. */
  title?: string;
  /** What a row is, singular and plural, for the count ("13 classes") and the footer. */
  unit?: [string, string];
}) {
  if (loading) return <TableSkeleton cols={cols.length} />;
  if (!server && !rows.length)
    return title ? (
      <section className="card">
        <div className="toolbar">
          <TableTitle title={title} count={unit ? `0 ${unit[1]}` : undefined} />
        </div>
        <p className="empty-state">{empty}</p>
      </section>
    ) : (
      <p className="empty-state card">{empty}</p>
    );
  const table = (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            {cols.map((c) => (
              <th
                key={c.h}
                className={c.right ? 'actions' : undefined}
                aria-sort={ariaSort(c.sort, server)}
              >
                {server && c.sort ? (
                  <SortHeader label={c.h} sortKey={c.sort} server={server} />
                ) : (
                  c.h
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={id(row)}>
              {cols.map((c) => (
                <td key={c.h} className={c.right ? 'actions' : undefined}>
                  {c.r(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
  if (server)
    return (
      <ServerShell server={server} empty={empty}>
        {table}
      </ServerShell>
    );
  // A handful of rows is easy to scan; past that, add a search box.
  const count = unit ? `${rows.length} ${rows.length === 1 ? unit[0] : unit[1]}` : undefined;
  return (
    <section className="card">
      {rows.length > 5 ? (
        <TableSearch total={rows.length} title={title} count={count} unit={unit}>
          {table}
        </TableSearch>
      ) : (
        <>
          {title && (
            <div className="toolbar">
              <TableTitle title={title} count={count} />
            </div>
          )}
          {table}
        </>
      )}
    </section>
  );
}

/** A table card's heading with its count chip ("Classes · 13 classes"). */
export function TableTitle({ title, count }: { title: string; count?: string }) {
  return (
    <h2 className="table-title">
      {title}
      {count && <span className="count-chip">{count}</span>}
    </h2>
  );
}

/**
 * A card in a page's side column (beside its main table): an icon, a title, a line under it,
 * then its form. Use inside <div className="page-split"> … <div className="side-stack">.
 */
export function SideCard({
  icon,
  title,
  sub,
  children,
}: {
  icon: IconName;
  title: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <section className="card card-body side-card">
      <header>
        <span className="side-card-icon">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <h2>{title}</h2>
          {sub && <small>{sub}</small>}
        </div>
      </header>
      {children}
    </section>
  );
}

type Campuses = { id: string; name: string }[];

/** The campus a record belongs to, or "All campuses" for one shared by every campus. */
export const campusLabel = (campusId: string | null | undefined, campuses: Campuses) =>
  campusId ? (campuses.find((c) => c.id === campusId)?.name ?? 'Other campus') : 'All campuses';

/** A Campus column, shown only to people who work across 2+ campuses. */
export const campusCol = <T extends { campusId?: string | null }>(campuses: Campuses): Col<T>[] =>
  campuses.length > 1
    ? [
        {
          h: 'Campus',
          r: (row) => (
            <Pill tone={row.campusId ? undefined : 'ok'}>
              {campusLabel(row.campusId, campuses)}
            </Pill>
          ),
        },
      ]
    : [];

export const Card = ({
  title,
  more,
  children,
}: {
  title?: string;
  /** A "View details" link to the full page this card summarises. */
  more?: string;
  children: ReactNode;
}) => (
  <section className="card">
    {title && (
      <header className="card-head">
        <h2>{title}</h2>
        {more && (
          <Link className="card-more" href={more}>
            View details →
          </Link>
        )}
      </header>
    )}
    <div className="card-body">{children}</div>
  </section>
);

export const Pill = ({
  tone,
  children,
}: {
  tone?: 'ok' | 'warn' | 'danger';
  children: ReactNode;
}) => <span className={tone ? `status ${tone}` : 'status'}>{children}</span>;

export const opts = <T,>(rows: T[], value: (r: T) => string, label: (r: T) => string) =>
  rows.map((r) => ({ value: value(r), label: label(r) }));

/** A name typed all in small letters ("sarwat ali") is shown with capitals; any other is left alone. */
export const displayName = (name: string): string =>
  name === name.toLowerCase() ? name.replace(/(^|[\s'-])\p{Ll}/gu, (m) => m.toUpperCase()) : name;

/** A phone number that dials when tapped (spaces and dashes are dropped from the link only). */
export const Tel = ({ n }: { n: string }) => <a href={`tel:${n.replace(/[^\d+]/g, '')}`}>{n}</a>;

/** An email address that opens the mail app. */
export const Mail = ({ to }: { to: string }) => <a href={`mailto:${to}`}>{to}</a>;

export const ActionLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <Link className="btn small secondary" href={href}>
    {children}
  </Link>
);

export interface Year {
  id: string;
  name: string;
  isCurrent: boolean;
  /** Set for a year that belongs to one campus. */
  campusName?: string | null;
}

/** "2026-27", or "2026-27 · North" when the list holds years of several campuses. */
export const yearLabel = (y: Year, all: Year[]) =>
  y.campusName && new Set(all.map((x) => x.campusName).filter(Boolean)).size > 1
    ? `${y.name} · ${y.campusName}`
    : y.name;

/** Picks the academic year a page works on (`?year=`); hidden while the school has only one. */
export const YearPicker = ({ years, value }: { years: Year[]; value?: string }) =>
  years.length < 2 ? null : (
    <form method="get" className="inline-form form card card-body year-bar">
      <label>
        Academic year
        <select name="year" defaultValue={value}>
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {yearLabel(y, years)}
              {y.isCurrent ? ' (current)' : ''}
            </option>
          ))}
        </select>
      </label>
      <button className="btn secondary" type="submit">
        Show
      </button>
    </form>
  );

/** The year to work on: the one asked for, else the current one, else the first. */
export const pickYear = (years: Year[], asked?: string) =>
  years.find((y) => y.id === asked) ?? years.find((y) => y.isCurrent) ?? years[0];

/** A thin progress bar: green from 70%, amber from 40%, red below. `null` draws it empty. */
export function Bar({ percent }: { percent: number | null }) {
  const p = percent ?? 0;
  const tone = percent === null ? '' : p >= 70 ? 'good' : p >= 40 ? 'mid' : 'low';
  return (
    <span className="bar" role="img" aria-label={percent === null ? 'no result yet' : `${p}%`}>
      <span className={`bar-fill ${tone}`} style={{ width: `${Math.min(100, p)}%` }} />
    </span>
  );
}
