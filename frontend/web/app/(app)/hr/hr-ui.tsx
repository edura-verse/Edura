import Link from 'next/link';
import { hasFeature, requirePermission, type Session } from '../../../lib/session';
import { Pill } from '../ui';

/** HR pages need the permission and the Standard plan (feature `hr`). Null = the plan lacks it. */
export async function requireHr(permission: string): Promise<Session | null> {
  const s = await requirePermission(permission);
  return hasFeature(s, 'hr') ? s : null;
}

export const UpgradeNotice = ({ what }: { what: string }) => (
  <div className="stack">
    <div className="page-head">
      <h1>{what}</h1>
    </div>
    <p className="empty-state card">
      Your plan does not include {what.toLowerCase()}. The Super Admin can upgrade under Finance,
      then Upgrade Plan. Leave is available on every plan.
    </p>
  </div>
);

const EMPLOYMENT_TONE: Record<string, 'ok' | 'warn' | 'danger'> = {
  active: 'ok',
  probation: 'warn',
  notice: 'warn',
  exited: 'danger',
};
export const EMPLOYMENT_LABEL: Record<string, string> = {
  active: 'Active',
  probation: 'On probation',
  notice: 'Serving notice',
  exited: 'Left',
};
export const EmploymentPill = ({ status }: { status: string }) => (
  <Pill tone={EMPLOYMENT_TONE[status]}>{EMPLOYMENT_LABEL[status] ?? status}</Pill>
);

const LEAVE_TONE: Record<string, 'ok' | 'warn' | 'danger' | undefined> = {
  approved: 'ok',
  pending: 'warn',
  rejected: 'danger',
};
export const LeavePill = ({ status }: { status: string }) => (
  <Pill tone={LEAVE_TONE[status]}>{status[0]?.toUpperCase() + status.slice(1)}</Pill>
);

export const CONTRACT_LABEL: Record<string, string> = {
  permanent: 'Permanent',
  fixed_term: 'Fixed-term',
  part_time: 'Part-time',
  visiting: 'Visiting',
};

/** A row of links acting as tabs; the current one is filled. */
export function Tabs({
  tabs,
  current,
  base,
}: {
  tabs: { key: string; label: string }[];
  current: string;
  base: string;
}) {
  return (
    <nav className="row" aria-label="Sections">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={`${base}?tab=${t.key}`}
          className={t.key === current ? 'btn small' : 'btn small secondary'}
          aria-current={t.key === current ? 'page' : undefined}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

/** Days written plainly: 1, 0.5, 2.5 days. */
export const daysText = (n: number) => `${n} day${n === 1 ? '' : 's'}`;

/** A score in basis points of the top mark as "3.9 / 5". */
export const scoreText = (bps: number | null) =>
  bps === null ? '—' : `${(bps / 2000).toFixed(2)} / 5`;
