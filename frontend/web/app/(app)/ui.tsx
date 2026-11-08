import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from '../icons';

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
}

export function Table<T>({
  cols,
  rows,
  empty,
  id,
}: {
  cols: Col<T>[];
  rows: T[];
  empty: string;
  id: (row: T) => string;
}) {
  if (!rows.length) return <p className="empty-state card">{empty}</p>;
  return (
    <section className="card">
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              {cols.map((c) => (
                <th key={c.h} className={c.right ? 'actions' : undefined}>
                  {c.h}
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
    </section>
  );
}

export const Card = ({ title, children }: { title?: string; children: ReactNode }) => (
  <section className="card">
    {title && (
      <header>
        <h2>{title}</h2>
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
