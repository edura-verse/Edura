import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { hasFeature, requirePermission, type Session } from '../../../lib/session';
import { PageHead, Pill } from '../ui';

// os-s4: pieces every payroll page shares.

export const newKey = () => randomUUID();

export const STATUS: Record<string, { label: string; tone?: 'ok' | 'warn' | 'danger' }> = {
  draft: { label: 'Draft', tone: 'warn' },
  submitted: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved, locked', tone: 'ok' },
  paid: { label: 'Paid', tone: 'ok' },
};
export const StatusPill = ({ status }: { status: string }) => {
  const s = STATUS[status] ?? { label: status };
  return <Pill tone={s.tone}>{s.label}</Pill>;
};

export const WARNINGS: Record<string, { label: string; tone: 'warn' | 'danger' }> = {
  NEGATIVE_NET: { label: 'Negative net pay', tone: 'danger' },
  NO_TAX_TABLE: { label: 'No tax table', tone: 'warn' },
  LEAVING_THIS_MONTH: { label: 'Leaving this month', tone: 'warn' },
  FINAL_SETTLEMENT: { label: 'Final settlement', tone: 'warn' },
  PAY_CHANGED_THIS_MONTH: { label: 'Pay changed this month', tone: 'warn' },
};

/** "2026-12" as "December 2026". */
export function monthLabel(period: string): string {
  const [y, m] = period.split('-').map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * A payroll page: the permission is checked, then the plan. A plan without payroll sees what it
 * would get, with a way to the plans page (the API refuses every call anyway).
 */
export async function payrollPage(
  permission: string,
  title: string,
): Promise<{ session: Session; blocked: React.ReactNode | null }> {
  const session = await requirePermission(permission);
  if (hasFeature(session, 'payroll')) return { session, blocked: null };
  return {
    session,
    blocked: (
      <div className="stack narrow">
        <PageHead title={title} />
        <section className="card card-body">
          <p>Payroll is part of the Standard and Enterprise plans.</p>
          <Link className="btn" href="/admin/subscription">
            See plans
          </Link>
        </section>
      </div>
    ),
  };
}

export const CALC_LABEL: Record<string, string> = {
  fixed: 'Fixed amount',
  bps_basic: 'Percentage of basic pay',
  bps_gross: 'Percentage of gross pay',
  per_absent_day: 'Absent days (a day’s pay each, or an amount per day)',
  per_late_mark: 'Late marks (a day’s pay each, or an amount per mark)',
  per_unpaid_leave_day: 'Unpaid leave days (a day’s pay each, or an amount per day)',
  tax_table: 'Income tax, from the tax table',
  loan_installment: 'Loan or advance installment',
};

/** What the person types for a calculation: rupees, a percentage, or nothing (worked out). */
export const CALC_INPUT: Record<string, 'amount' | 'percent' | 'none'> = {
  fixed: 'amount',
  bps_basic: 'percent',
  bps_gross: 'percent',
  per_absent_day: 'amount',
  per_late_mark: 'amount',
  per_unpaid_leave_day: 'amount',
  tax_table: 'none',
  loan_installment: 'none',
};

/** Basis points as a percentage, "12.5%". */
export const pctText = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, '')}%`;
