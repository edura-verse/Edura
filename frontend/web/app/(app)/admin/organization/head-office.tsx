import Link from 'next/link';
import type { ReactNode } from 'react';
import { bps } from '../../reports/format';

/** os-s10: the head-office pages. A small row of links so each page is one step from the others. */
const PAGES: [string, string][] = [
  ['/admin/organization/dashboard', 'Dashboard'],
  ['/admin/organization/comparison', 'Campus comparison'],
  ['/reports', 'Reports'],
  ['/admin/organization/library', 'Shared library'],
  ['/admin/organization/settings', 'Defaults'],
  ['/admin/organization/franchise', 'Franchise billing'],
];

export function OrgTabs({ active }: { active: string }) {
  return (
    <nav className="row" aria-label="Head office">
      {PAGES.map(([href, label]) => (
        <Link
          key={href}
          href={href}
          className={href === active ? 'btn small' : 'btn small secondary'}
          aria-current={href === active ? 'page' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export const NoAccess = ({ children }: { children?: ReactNode }) => (
  <p className="empty-state card">
    {children ??
      'Head office pages are for a Super Admin of the organization, on the Enterprise plan.'}
  </p>
);

/** A metric value for display: basis points as a percent, hundredths as a ratio, paisa as rupees. */
export function metricText(type: string, v: number | null, pkr: (n: number) => string): string {
  if (v === null) return '—';
  if (type === 'bps') return bps(v);
  if (type === 'money') return pkr(v);
  if (type === 'ratio') return (v / 100).toFixed(1);
  return v.toLocaleString('en-PK');
}

export const KIND: Record<string, string> = {
  letter_template: 'Letter template',
  message_template: 'Message template',
  policy: 'Policy',
  course: 'Course',
};
