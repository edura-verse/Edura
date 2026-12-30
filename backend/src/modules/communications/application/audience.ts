import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import type { FeeStatus } from '../domain/audience.js';
import { placeholdersOf } from '../domain/placeholders.js';

export type RecipientKind = 'staff' | 'student' | 'guardian' | 'picked';
export interface Recipient {
  userId: string;
  kind: RecipientKind;
  /** The students this message is about for this person (themself, or the children in the audience). */
  children: string[];
  /** The campus their notification belongs to. */
  campusId: string | null;
}

/** A JSON array parameter as a uuid[] (one parameter however long the list is). */
const uuidArray = (ids: readonly string[]): SQL =>
  sql`array(select jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb)::uuid)`;

/** The fee vouchers that make a student match a fee condition (for {amount_due} and friends). */
export function voucherCondition(f: FeeStatus, today: string): SQL {
  switch (f.state) {
    case 'overdue':
      return sql`b.balance_minor > 0 and b.due_on < ${today}::date`;
    case 'outstanding':
      return sql`b.balance_minor > 0`;
    case 'due_in':
      return sql`b.balance_minor > 0 and b.due_on = ${today}::date + ${f.days}::int`;
    case 'overdue_by':
      return sql`b.balance_minor > 0 and b.due_on = ${today}::date - ${f.days}::int`;
    case 'paid_up':
      return sql`false`;
  }
}

const money = (minor: number) => `PKR ${(minor / 100).toLocaleString('en-PK')}`;
const fmtDate = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
const list = (xs: string[]) =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} & ${xs[xs.length - 1]}`;

/**
 * The values of the placeholders each person's message needs. Only what the bodies use is looked up.
 * `vars` are the values the sender typed (event_name, venue, ...).
 */
export async function renderContexts(
  tx: Tx,
  recipients: Recipient[],
  bodies: string[],
  fee: FeeStatus | undefined,
  today: string,
  vars: Record<string, string>,
): Promise<Map<string, Record<string, string>>> {
  const used = new Set(bodies.flatMap(placeholdersOf));
  const ids = recipients.map((r) => r.userId);
  const out = new Map<string, Record<string, string>>();
  const inst =
    (
      await tx.execute<{ name: string }>(sql`
      select coalesce((select display_name from institution_settings limit 1), i.legal_name) as name
      from institutions i where i.id = nullif(current_setting('app.tenant_id', true), '')::uuid`)
    ).rows[0]?.name ?? '';
  const names = new Map<string, string>();
  const kids = [...new Set(recipients.flatMap((r) => r.children))];
  if (ids.length) {
    const rows = (
      await tx.execute<{ id: string; name: string }>(sql`
        select id, display_name as name from users where id = any(${uuidArray([...new Set([...ids, ...kids])])})`)
    ).rows;
    for (const r of rows) names.set(r.id, r.name);
  }
  const classOf = new Map<string, string>();
  const campusName = new Map<string, string>();
  if (kids.length && (used.has('class_name') || used.has('campus_name'))) {
    for (const r of (
      await tx.execute<{ s: string; cls: string | null; campus: string | null }>(sql`
        select s.user_id as s,
          (select c.name from class_enrolments e join academic_sessions x on x.id = e.session_id and x.is_current
             join classes c on c.id = e.class_id where e.student_user_id = s.user_id and e.status = 'enrolled' limit 1) as cls,
          (select cp.name from campuses cp where cp.id = s.campus_id) as campus
        from students s where s.user_id = any(${uuidArray(kids)})`)
    ).rows) {
      if (r.cls) classOf.set(r.s, r.cls);
      if (r.campus) campusName.set(r.s, r.campus);
    }
  }
  const owed = new Map<string, { amount: number; due: string; titles: string[] }>();
  if (
    fee &&
    kids.length &&
    (used.has('amount_due') || used.has('due_date') || used.has('voucher_title'))
  ) {
    for (const r of (
      await tx.execute<{ s: string; amount: string; due: string; titles: string[] }>(sql`
        select b.student_user_id as s, sum(b.balance_minor)::bigint::text as amount, min(b.due_on)::text as due,
          array_agg(distinct b.title) as titles
        from fee_voucher_balances b
        where b.student_user_id = any(${uuidArray(kids)}) and ${voucherCondition(fee, today)}
        group by 1`)
    ).rows)
      owed.set(r.s, { amount: Number(r.amount), due: r.due, titles: r.titles });
  }
  for (const r of recipients) {
    const k = r.children;
    const fees = k.map((c) => owed.get(c)).filter((x): x is NonNullable<typeof x> => Boolean(x));
    const cls = [...new Set(k.map((c) => classOf.get(c)).filter((x): x is string => Boolean(x)))];
    out.set(r.userId, {
      ...vars,
      recipient_name: names.get(r.userId) ?? '',
      institute_name: inst,
      campus_name: k.map((c) => campusName.get(c)).find(Boolean) ?? inst,
      today: fmtDate(today),
      student_name: list(k.map((c) => names.get(c) ?? '').filter(Boolean)) || 'your child',
      class_name: list(cls) || 'the class',
      amount_due: money(fees.reduce((t, f) => t + f.amount, 0)),
      due_date: fees.length ? fmtDate(fees.map((f) => f.due).sort()[0] as string) : '',
      voucher_title: list([...new Set(fees.flatMap((f) => f.titles))].slice(0, 3)),
    });
  }
  return out;
}
