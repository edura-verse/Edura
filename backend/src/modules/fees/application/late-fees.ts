import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { todayFor } from '../../academics/application/academics.service.js';

/** Money columns and the fee_voucher_balances view are int4: no voucher may be worth more than this. */
export const MAX_MINOR = 2_147_483_647;

export type LateFeeMode = 'once' | 'day' | 'week' | 'month';

/**
 * Late-fee units owed on `today` by a voucher `v` (late_fee_mode, due_on). A unit starts on the first
 * late day: one day late is already 1 day, 1 week, 1 month. Months add like dates (Jan 31 + 1 month =
 * Feb 28), so month 2 of a voucher due Jan 31 starts on Mar 1.
 */
export const lateUnits = (today: string) => sql`case v.late_fee_mode
  when 'once' then 1
  when 'day' then ${today}::date - v.due_on
  when 'week' then (${today}::date - v.due_on + 6) / 7
  else (select m + (v.due_on + make_interval(months => m) < ${today}::date)::int
    from (select (extract(year from x) * 12 + extract(month from x))::int as m from age(${today}::date, v.due_on) x) s)
end`;

/**
 * Tops up each overdue voucher's late fee to what its rule says is owed today (units late x the
 * rate), as one 'late_fee' adjustment per top-up. No scheduler: the host is off most nights, so
 * readers call this and it catches up on every missed day. Stops once the voucher is paid in full.
 */
export async function accrueLateFees(tx: Tx, only: SQL = sql``) {
  const today = await todayFor(tx);
  const owed = sql`
    select v.id, v.institution_id, v.campus_id, v.created_by, v.late_fee_mode, v.late_fee_minor, u.units,
      least(u.units::bigint * v.late_fee_minor - coalesce(l.charged, 0), ${MAX_MINOR} - b.net_minor::bigint) as top
    from fee_vouchers v join fee_voucher_balances b on b.id = v.id
    cross join lateral (select ${lateUnits(today)} as units) u
    left join lateral (select sum(j.amount_minor) as charged from fee_adjustments j where j.voucher_id = v.id and j.kind = 'late_fee') l on true
    where v.late_fee_mode is not null and v.due_on < ${today}::date and b.balance_minor > 0 ${only}`;
  // Cheap check first, so an up-to-date school takes no locks on a read.
  if (!(await tx.execute(sql`select 1 from (${owed}) o where o.top > 0 limit 1`)).rows.length)
    return;
  // Lock as pay() and adjust() do; a second reader waits here, then sees the first one's top-up.
  await tx.execute(
    sql`select 1 from fee_vouchers v where v.late_fee_mode is not null and v.due_on < ${today}::date ${only} order by v.id for update`,
  );
  await tx.execute(sql`
    insert into fee_adjustments (institution_id, campus_id, voucher_id, kind, amount_minor, reason, authorized_by)
    select o.institution_id, o.campus_id, o.id, 'late_fee', o.top,
      case o.late_fee_mode when 'once' then 'Late fee (one-time)'
        else format('Late fee: %s %s%s late at PKR %s per %s', o.units, o.late_fee_mode,
          case when o.units = 1 then '' else 's' end, o.late_fee_minor / 100, o.late_fee_mode) end,
      o.created_by
    from (${owed}) o where o.top > 0`);
}
