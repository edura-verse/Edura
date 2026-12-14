import { type SQL, sql } from 'drizzle-orm';
import type { Tx } from '../../../platform/db/db.js';
import { memberInScope, roleApplies } from '../../../platform/db/tenant-service.js';
import { type Audience, type FeeStatus } from '../domain/audience.js';
import { EXTERNAL_CHANNELS, type ExternalChannel } from '../domain/delivery.js';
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

function feeCondition(f: FeeStatus, today: string): SQL {
  const owes = (extra: SQL) =>
    sql`exists (select 1 from fee_voucher_balances b where b.student_user_id = s.user_id and b.balance_minor > 0 and ${extra})`;
  switch (f.state) {
    case 'overdue':
      return owes(sql`b.due_on < ${today}::date`);
    case 'outstanding':
      return owes(sql`true`);
    case 'due_in':
      return owes(sql`b.due_on = ${today}::date + ${f.days}::int`);
    case 'overdue_by':
      return owes(sql`b.due_on = ${today}::date - ${f.days}::int`);
    case 'paid_up':
      return sql`not exists (select 1 from fee_voucher_balances b where b.student_user_id = s.user_id and b.balance_minor > 0)`;
  }
}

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

const FALLBACK_CAMPUS = sql`(select id from campuses where status = 'active' order by created_at limit 1)`;

/**
 * Everyone an audience reaches, today. Runs under the caller's campus scope (RLS), so a campus
 * administrator can only ever reach their own campus. Active accounts only.
 */
export async function resolveAudience(
  tx: Tx,
  a: Audience,
  today: string,
  campaignCampusId: string | null,
): Promise<Recipient[]> {
  const out = new Map<string, Recipient>();
  const add = (
    userId: string,
    kind: RecipientKind,
    children: string[],
    campusId: string | null,
  ) => {
    const have = out.get(userId);
    if (have) {
      for (const c of children) if (!have.children.includes(c)) have.children.push(c);
      return;
    }
    out.set(userId, { userId, kind, children: [...children], campusId });
  };

  if (a.roles.includes('students') || a.roles.includes('guardians')) {
    const conds: SQL[] = [sql`s.archived_at is null`, sql`m.status = 'active'`];
    if (a.campusIds.length) conds.push(sql`s.campus_id = any(${uuidArray(a.campusIds)})`);
    if (a.classIds.length || a.sectionIds.length)
      conds.push(sql`exists (
        select 1 from class_enrolments e
        join academic_sessions x on x.id = e.session_id and x.is_current
        join classes c on c.id = e.class_id
        where e.student_user_id = s.user_id and e.status = 'enrolled'
          ${a.classIds.length ? sql`and e.class_id = any(${uuidArray(a.classIds)})` : sql``}
          ${a.sectionIds.length ? sql`and c.section_id = any(${uuidArray(a.sectionIds)})` : sql``})`);
    if (a.feeStatus) conds.push(feeCondition(a.feeStatus, today));
    const students = (
      await tx.execute<{ u: string; campus: string | null }>(sql`
        select s.user_id as u, s.campus_id as campus from students s
        join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id
        where ${sql.join(conds, sql` and `)}`)
    ).rows;
    const campusOf = new Map(students.map((s) => [s.u, s.campus]));
    if (a.roles.includes('students'))
      for (const s of students) add(s.u, 'student', [s.u], s.campus);
    if (a.roles.includes('guardians') && students.length) {
      const links = (
        await tx.execute<{ g: string; s: string }>(sql`
          select gl.guardian_user_id as g, gl.student_user_id as s from guardian_links gl
          join memberships m on m.institution_id = gl.institution_id and m.user_id = gl.guardian_user_id and m.status = 'active'
          where gl.student_user_id = any(${uuidArray(students.map((s) => s.u))})`)
      ).rows;
      for (const l of links) add(l.g, 'guardian', [l.s], campusOf.get(l.s) ?? null);
    }
  }

  if (a.roles.includes('staff')) {
    const classFilter = a.classIds.length || a.sectionIds.length;
    const teachers = classFilter
      ? sql`and m.user_id in (
          select c.class_teacher_user_id from classes c where c.class_teacher_user_id is not null
            ${a.classIds.length ? sql`and c.id = any(${uuidArray(a.classIds)})` : sql``}
            ${a.sectionIds.length ? sql`and c.section_id = any(${uuidArray(a.sectionIds)})` : sql``}
          union select cs.teacher_user_id from class_subjects cs join classes c on c.id = cs.class_id
            where cs.teacher_user_id is not null
            ${a.classIds.length ? sql`and c.id = any(${uuidArray(a.classIds)})` : sql``}
            ${a.sectionIds.length ? sql`and c.section_id = any(${uuidArray(a.sectionIds)})` : sql``})`
      : sql``;
    const staff = (
      await tx.execute<{ u: string; campus: string | null }>(sql`
        select m.user_id as u, min(mr.campus_id::text)::uuid as campus from memberships m
        join membership_roles mr on mr.membership_id = m.id
        join roles r on r.id = mr.role_id and r.institution_id = m.institution_id
        where m.status = 'active' and r.key not in ('student', 'guardian') and ${roleApplies('mr')}
          ${a.campusIds.length ? sql`and (mr.campus_id is null or mr.campus_id = any(${uuidArray(a.campusIds)}))` : sql``}
          ${teachers}
        group by m.user_id`)
    ).rows;
    for (const s of staff) add(s.u, 'staff', [], s.campus);
  }

  if (a.userIds.length) {
    const picked = (
      await tx.execute<{ u: string }>(sql`
        select m.user_id as u from memberships m
        where m.status = 'active' and m.user_id = any(${uuidArray(a.userIds)}) and ${memberInScope('m')}`)
    ).rows;
    const kids = picked.length
      ? (
          await tx.execute<{ g: string; s: string }>(sql`
            select guardian_user_id as g, student_user_id as s from guardian_links
            where guardian_user_id = any(${uuidArray(picked.map((p) => p.u))})`)
        ).rows
      : [];
    for (const p of picked)
      add(
        p.u,
        'picked',
        kids.filter((k) => k.g === p.u).map((k) => k.s),
        null,
      );
  }

  // Everyone needs a campus for their notification: their child's, else the campaign's, else the first.
  const fallback =
    campaignCampusId ??
    (await tx.execute<{ id: string }>(sql`select ${FALLBACK_CAMPUS} as id`)).rows[0]?.id ??
    null;
  for (const r of out.values()) r.campusId ??= fallback;
  return [...out.values()];
}

export interface ChannelReach {
  reachable: number;
  optedOut: number;
  noContact: number;
}
export interface Preview {
  total: number;
  byKind: Record<RecipientKind, number>;
  reach: Record<ExternalChannel, ChannelReach>;
}

/** Counts only (no names): how many people, and for each outside channel who can really be reached. */
export async function previewAudience(
  tx: Tx,
  a: Audience,
  today: string,
  campaignCampusId: string | null,
): Promise<Preview & { recipients: Recipient[] }> {
  const recipients = await resolveAudience(tx, a, today, campaignCampusId);
  const byKind: Record<RecipientKind, number> = { staff: 0, student: 0, guardian: 0, picked: 0 };
  for (const r of recipients) byKind[r.kind]++;
  const reach = Object.fromEntries(
    EXTERNAL_CHANNELS.map((c) => [c, { reachable: 0, optedOut: 0, noContact: 0 }]),
  ) as Record<ExternalChannel, ChannelReach>;
  if (recipients.length) {
    const rows = (
      await tx.execute<{ id: string; email: boolean; phone: boolean; out: string[] }>(sql`
        select u.id, (coalesce(u.email, '') <> '') as email,
          (coalesce(
            (select nullif(phone, '') from guardians g where g.user_id = u.id),
            (select nullif(phone, '') from students s where s.user_id = u.id),
            (select nullif(phone, '') from staff_profiles p where p.user_id = u.id)) is not null) as phone,
          coalesce((select array_agg(cp.channel) from comms_preferences cp where cp.user_id = u.id and cp.opted_out), '{}') as out
        from users u where u.id = any(${uuidArray(recipients.map((r) => r.userId))})`)
    ).rows;
    for (const r of rows)
      for (const c of EXTERNAL_CHANNELS) {
        const has = c === 'email' ? r.email : r.phone;
        if (!has) reach[c].noContact++;
        else if (r.out.includes(c)) reach[c].optedOut++;
        else reach[c].reachable++;
      }
  }
  return { total: recipients.length, byKind, reach, recipients };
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
