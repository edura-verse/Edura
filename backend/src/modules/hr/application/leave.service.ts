import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  type ApprovalActor,
  cancelApproval,
  decideApproval,
  isApprovalRequired,
  requestApproval,
} from '../../../platform/approvals/engine.js';
import { recordAudit } from '../../../platform/audit/audit.js';
import type { Actor } from '../../../platform/authz/actor.js';
import { Db, type Tx } from '../../../platform/db/db.js';
import { inList } from '../../../platform/db/in-list.js';
import { pgConstraint, TenantService } from '../../../platform/db/tenant-service.js';
import { AppError, invalid } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import { notifyUsers } from '../../communications/application/notify.js';
import { FilesService, sniff } from '../../files/application/files.service.js';
import { assertStaff, campusOf, staffIds } from './scope.js';

/** How far back a person may apply for leave they already took (a sick day found out about later). */
const BACKDATE_DAYS = 31;

export interface LeaveTypeInput {
  name: string;
  paid: boolean;
  /** null = no limit (typical for unpaid leave): such leave is never checked against a balance. */
  annualDays: number | null;
  carryForwardMax: number;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
}

type TypeRow = {
  id: string;
  key: string;
  name: string;
  paid: boolean;
  annual_days: number | null;
  carry_forward_max: number;
  half_day_allowed: boolean;
  document_after_days: number | null;
  archived_at: string | null;
};
const typeView = (t: TypeRow) => ({
  id: t.id,
  key: t.key,
  name: t.name,
  paid: t.paid,
  annualDays: t.annual_days,
  carryForwardMax: t.carry_forward_max,
  halfDayAllowed: t.half_day_allowed,
  documentAfterDays: t.document_after_days,
  archivedAt: t.archived_at,
});
const TYPE_COLS = sql`id, key, name, paid, annual_days::float8 as annual_days, carry_forward_max::float8 as carry_forward_max,
  half_day_allowed, document_after_days, archived_at::text as archived_at`;

/** The usual leave types of a Pakistani organization, added with one click and editable afterwards. */
const STANDARD_TYPES: { key: string; v: LeaveTypeInput }[] = [
  {
    key: 'casual',
    v: {
      name: 'Casual leave',
      paid: true,
      annualDays: 10,
      carryForwardMax: 0,
      halfDayAllowed: true,
      documentAfterDays: null,
    },
  },
  {
    key: 'sick',
    v: {
      name: 'Sick leave',
      paid: true,
      annualDays: 8,
      carryForwardMax: 0,
      halfDayAllowed: true,
      documentAfterDays: 2,
    },
  },
  {
    key: 'annual',
    v: {
      name: 'Annual leave',
      paid: true,
      annualDays: 14,
      carryForwardMax: 7,
      halfDayAllowed: false,
      documentAfterDays: null,
    },
  },
  {
    key: 'unpaid',
    v: {
      name: 'Unpaid leave',
      paid: false,
      annualDays: null,
      carryForwardMax: 0,
      halfDayAllowed: false,
      documentAfterDays: null,
    },
  },
];

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40) || 'leave';

export interface ApplyInput {
  leaveTypeId: string;
  from: string;
  to: string;
  halfDay: boolean;
  reason?: string;
  documentFileId?: string;
  idempotencyKey: string;
}

export interface ApplicationFilter {
  status?: 'pending' | 'approved' | 'rejected' | 'cancelled';
  userId?: string;
  from?: string;
  to?: string;
  page: number;
  pageSize: number;
}

type AppRow = {
  id: string;
  user_id: string;
  name: string;
  campus_id: string;
  leave_type_id: string;
  type_name: string;
  paid: boolean;
  from_date: string;
  to_date: string;
  half_day: boolean;
  days: number;
  reason: string | null;
  document_file_id: string | null;
  status: string;
  decided_by_name: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
};
const appView = (x: AppRow) => ({
  id: x.id,
  userId: x.user_id,
  name: x.name,
  campusId: x.campus_id,
  leaveTypeId: x.leave_type_id,
  typeName: x.type_name,
  paid: x.paid,
  from: x.from_date,
  to: x.to_date,
  halfDay: x.half_day,
  days: x.days,
  reason: x.reason,
  documentFileId: x.document_file_id,
  status: x.status,
  decidedBy: x.decided_by_name,
  decidedAt: x.decided_at,
  decisionNote: x.decision_note,
  createdAt: x.created_at,
});
const APP_SELECT = sql`
  select a.id, a.user_id, u.display_name as name, a.campus_id, a.leave_type_id, t.name as type_name, t.paid,
    a.from_date::text, a.to_date::text, a.half_day, a.days::float8 as days, a.reason, a.document_file_id,
    a.status, d.display_name as decided_by_name, a.decided_at::text, a.decision_note, a.created_at::text
  from leave_applications a
  join users u on u.id = a.user_id
  join leave_types t on t.id = a.leave_type_id
  left join users d on d.id = a.decided_by`;

/** Serialises everything that spends one person's leave (apply, approve, cancel). Released at commit. */
const lockPerson = (tx: Tx, userId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`leave:${userId}`}, 0))`);

/** Working days (institute days off and published holidays excluded) from..to, one entry per day. */
export async function workingDays(tx: Tx, from: string, to: string): Promise<string[]> {
  const r = await tx.execute<{ d: string }>(sql`
    select d::date::text as d from generate_series(${from}::date, ${to}::date, interval '1 day') d
    where extract(isodow from d)::int = any(coalesce((select working_days from institution_settings limit 1), '{1,2,3,4,5,6}'))
      and not exists (select 1 from calendar_events e where e.category = 'holiday' and e.status = 'published'
                      and d::date between e.starts_on and e.ends_on)
    order by 1`);
  return r.rows.map((x) => x.d);
}

/**
 * Makes sure this year's entitlement (and what carries over from last year) is in the ledger for
 * these people. Idempotent: the ledger's unique indexes make a repeat do nothing.
 * ponytail: entitlement is written the first time anyone looks (no yearly job) and is not pro-rated
 * for mid-year joiners (HR adds an adjustment); carry-forward is fixed at that moment.
 */
export async function ensureEntitlements(
  tx: Tx,
  institutionId: string,
  userIds: string[],
  year: number,
) {
  if (!userIds.length) return;
  await tx.execute(sql`
    insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days, note)
    select ${institutionId}, u, t.id, ${year}, 'accrual', t.annual_days, 'Yearly entitlement'
    from unnest(array[${inList(userIds)}]::uuid[]) u cross join leave_types t
    where t.archived_at is null and t.annual_days > 0
    on conflict do nothing`);
  await tx.execute(sql`
    insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days, note)
    select ${institutionId}, p.user_id, p.leave_type_id, ${year}, 'carry_forward', least(p.bal, t.carry_forward_max),
      'Carried forward from ' || (${year}::int - 1)
    from (select user_id, leave_type_id, sum(days) as bal from leave_ledger
          where year = ${year - 1} and user_id = any(array[${inList(userIds)}]::uuid[]) group by 1, 2) p
    join leave_types t on t.id = p.leave_type_id and t.archived_at is null and t.carry_forward_max > 0
    where p.bal > 0
    on conflict do nothing`);
}

const audit = (
  tx: Tx,
  a: Actor,
  action: string,
  entityType: string,
  entityId: string,
  meta: Record<string, unknown>,
) =>
  recordAudit(tx, {
    institutionId: a.institutionId,
    actorUserId: a.userId,
    action,
    entityType,
    entityId,
    meta,
  });

/** Locks one application and returns it (FOR UPDATE), so decisions and cancellations take turns. */
async function lockApp(tx: Tx, id: string) {
  const [x] = (
    await tx.execute<{
      id: string;
      user_id: string;
      campus_id: string;
      leave_type_id: string;
      from_date: string;
      to_date: string;
      days: number;
      status: string;
      type_name: string;
      annual_days: number | null;
    }>(sql`
      select a.id, a.user_id, a.campus_id, a.leave_type_id, a.from_date::text, a.to_date::text, a.days::float8 as days,
        a.status, t.name as type_name, t.annual_days::float8 as annual_days
      from leave_applications a join leave_types t on t.id = a.leave_type_id
      where a.id = ${id} for update of a`)
  ).rows;
  if (!x) throw new AppError('RESOURCE_NOT_FOUND');
  return x;
}

/**
 * Approve or reject, in the caller's transaction: the approvals engine (Stage 1) calls this same
 * function from its handler, so an application can never be half-decided.
 */
export async function decideLeaveIn(
  tx: Tx,
  a: Actor,
  id: string,
  decision: 'approve' | 'reject',
  note?: string,
  /** The organization switched approval off for leave: nobody decides, the system approves. */
  auto = false,
) {
  const app = await lockApp(tx, id);
  if (app.user_id === a.userId && !auto) throw new AppError('LEAVE_OWN_REQUEST');
  await lockPerson(tx, app.user_id);
  if (app.status !== 'pending') throw new AppError('LEAVE_NOT_PENDING');
  const year = Number(app.from_date.slice(0, 4));

  if (decision === 'reject') {
    if (!note?.trim()) throw invalid('note', 'say why the leave is rejected');
    await tx.execute(sql`delete from leave_days where application_id = ${id}`);
    await tx.execute(sql`
      update leave_applications set status = 'rejected', decided_by = ${a.userId}, decided_at = now(), decision_note = ${note}
      where id = ${id}`);
  } else {
    if (app.annual_days !== null) {
      await ensureEntitlements(tx, a.institutionId, [app.user_id], year);
      const [b] = (
        await tx.execute<{ bal: number; others: number }>(sql`
          select coalesce(sum(days), 0)::float8 as bal,
            (select coalesce(sum(p.days), 0)::float8 from leave_applications p
              where p.user_id = ${app.user_id} and p.leave_type_id = ${app.leave_type_id} and p.status = 'pending'
                and p.id <> ${id} and extract(year from p.from_date) = ${year}) as others
          from leave_ledger where user_id = ${app.user_id} and leave_type_id = ${app.leave_type_id} and year = ${year}`)
      ).rows;
      // Other pending applications are promises too; this one is the one being approved.
      if ((b?.bal ?? 0) - (b?.others ?? 0) < app.days)
        throw new AppError('LEAVE_INSUFFICIENT_BALANCE', {
          available: (b?.bal ?? 0) - (b?.others ?? 0),
          requested: app.days,
        });
      await tx.execute(sql`
        insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days, application_id, note, created_by)
        values (${a.institutionId}, ${app.user_id}, ${app.leave_type_id}, ${year}, 'used', ${-app.days}, ${id},
          ${`${app.type_name} ${app.from_date}`}, ${a.userId})`);
    }
    await tx.execute(sql`
      update leave_applications set status = 'approved', decided_by = ${auto ? null : a.userId}, decided_at = now(), decision_note = ${note ?? null}
      where id = ${id}`);
    // The days appear in staff attendance as "leave", in this same transaction. A day the person
    // actually checked in is left alone. The evidence tag lets a cancellation take its own marks back.
    await tx.execute(sql`
      insert into staff_attendance (institution_id, campus_id, user_id, on_date, status, recorded_by, method, evidence)
      select ${a.institutionId}, ${app.campus_id}, d.user_id, d.on_date, 'leave', ${a.userId}, 'manual',
        jsonb_build_object('leave_application_id', ${id}::text)
      from leave_days d where d.application_id = ${id}
      on conflict (user_id, on_date) do update
        set status = 'leave', recorded_by = excluded.recorded_by, evidence = excluded.evidence
        where staff_attendance.check_in is null`);
  }
  await audit(
    tx,
    a,
    decision === 'approve' ? 'leave.approved' : 'leave.rejected',
    'leave_application',
    id,
    { userId: app.user_id, days: app.days, note: note ?? null, auto },
  );
  return { id, status: decision === 'approve' ? 'approved' : 'rejected' };
}

/**
 * A pending application withdrawn (by the applicant, an approver, or through the approvals inbox):
 * the days are freed. Runs from the `leave` kind's onCancelled hook, in the same transaction.
 */
export async function cancelPendingIn(tx: Tx, a: Actor, id: string) {
  const app = await lockApp(tx, id);
  if (app.status !== 'pending') return;
  await lockPerson(tx, app.user_id);
  await tx.execute(sql`delete from leave_days where application_id = ${id}`);
  await tx.execute(
    sql`update leave_applications set status = 'cancelled', cancelled_at = now() where id = ${id}`,
  );
  if (app.user_id !== a.userId)
    await notifyUsers(tx, a.institutionId, [app.user_id], {
      kind: 'leave',
      title: 'Leave cancelled',
      body: `Your ${app.type_name} (${app.from_date}) was cancelled by an approver.`,
      link: '/leave',
      campusId: app.campus_id,
    });
  await audit(tx, a, 'leave.cancelled', 'leave_application', id, {
    userId: app.user_id,
    wasApproved: false,
    days: app.days,
  });
}

@Injectable()
export class LeaveService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(FilesService) private readonly files: FilesService,
  ) {
    super(db);
  }

  /** Stores a supporting document (image or PDF) for the person's own leave application. */
  async uploadDocument(a: Actor, name: string, body: Buffer) {
    const type = sniff(body);
    if (!type || type.kind === 'audio') throw new AppError('UNSUPPORTED_MEDIA_TYPE');
    const campusId = await this.tenant(a, (tx) => campusOf(tx, a, a.userId));
    return this.files.upload({ ...a, campus: { campusId } }, name, body);
  }

  // ── Leave types ──────────────────────────────────────────────────────────

  /** Active types for the apply form; HR also asks for archived ones. */
  types(a: Actor, withArchived = false) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<TypeRow>(
          sql`select ${TYPE_COLS} from leave_types ${withArchived ? sql`` : sql`where archived_at is null`} order by archived_at nulls first, name`,
        )
      ).rows.map(typeView),
    );
  }

  createType(a: Actor, input: LeaveTypeInput) {
    return this.tenant(a, async (tx) => {
      const key = slug(input.name);
      const r = await tx.execute<{ id: string }>(sql`
        insert into leave_types (institution_id, key, name, paid, annual_days, carry_forward_max, half_day_allowed, document_after_days)
        values (${a.institutionId}, ${key}, ${input.name}, ${input.paid}, ${input.annualDays}, ${input.carryForwardMax},
          ${input.halfDayAllowed}, ${input.documentAfterDays})
        on conflict (institution_id, key) do nothing returning id`);
      const id = r.rows[0]?.id;
      if (!id) throw new AppError('RESOURCE_CONFLICT');
      await this.audit(tx, a, 'leave.type_saved', 'leave_type', id, { name: input.name });
      return { id };
    });
  }

  /** The usual four types, skipping any whose key already exists. Returns how many were added. */
  addStandardTypes(a: Actor) {
    return this.tenant(a, async (tx) => {
      let added = 0;
      for (const { key, v } of STANDARD_TYPES) {
        const r = await tx.execute(sql`
          insert into leave_types (institution_id, key, name, paid, annual_days, carry_forward_max, half_day_allowed, document_after_days)
          values (${a.institutionId}, ${key}, ${v.name}, ${v.paid}, ${v.annualDays}, ${v.carryForwardMax},
            ${v.halfDayAllowed}, ${v.documentAfterDays})
          on conflict (institution_id, key) do nothing`);
        added += r.rowCount ?? 0;
      }
      if (added)
        await this.audit(tx, a, 'leave.standard_types_added', 'leave_type', undefined, { added });
      return { added };
    });
  }

  updateType(a: Actor, id: string, input: LeaveTypeInput) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(sql`
        update leave_types set name = ${input.name}, paid = ${input.paid}, annual_days = ${input.annualDays},
          carry_forward_max = ${input.carryForwardMax}, half_day_allowed = ${input.halfDayAllowed},
          document_after_days = ${input.documentAfterDays}
        where id = ${id}`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'leave.type_saved', 'leave_type', id, { name: input.name });
    });
  }

  /** Archived types keep their history; nobody can apply for them any more. */
  setTypeArchived(a: Actor, id: string, archived: boolean) {
    return this.tenant(a, async (tx) => {
      const r = await tx.execute(
        sql`update leave_types set archived_at = ${archived ? sql`now()` : sql`null`} where id = ${id}`,
      );
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(
        tx,
        a,
        archived ? 'leave.type_archived' : 'leave.type_restored',
        'leave_type',
        id,
      );
    });
  }

  // ── Balances ─────────────────────────────────────────────────────────────

  private async balancesIn(tx: Tx, a: Actor, userId: string, year: number) {
    await ensureEntitlements(tx, a.institutionId, [userId], year);
    const r = await tx.execute<{
      id: string;
      key: string;
      name: string;
      paid: boolean;
      annual_days: number | null;
      half_day_allowed: boolean;
      document_after_days: number | null;
      entitled: number;
      taken: number;
      adjusted: number;
      balance: number;
      pending: number;
    }>(sql`
      select t.id, t.key, t.name, t.paid, t.annual_days::float8 as annual_days, t.half_day_allowed, t.document_after_days,
        coalesce(sum(l.days) filter (where l.kind in ('accrual', 'carry_forward')), 0)::float8 as entitled,
        (-coalesce(sum(l.days) filter (where l.kind in ('used', 'returned')), 0))::float8 as taken,
        coalesce(sum(l.days) filter (where l.kind = 'adjustment'), 0)::float8 as adjusted,
        coalesce(sum(l.days), 0)::float8 as balance,
        (select coalesce(sum(p.days), 0)::float8 from leave_applications p
          where p.user_id = ${userId} and p.leave_type_id = t.id and p.status = 'pending'
            and extract(year from p.from_date) = ${year}) as pending
      from leave_types t
      left join leave_ledger l on l.leave_type_id = t.id and l.user_id = ${userId} and l.year = ${year}
      where t.archived_at is null
      group by t.id order by t.name`);
    return r.rows.map((x) => ({
      leaveTypeId: x.id,
      key: x.key,
      name: x.name,
      paid: x.paid,
      annualDays: x.annual_days,
      halfDayAllowed: x.half_day_allowed,
      documentAfterDays: x.document_after_days,
      year,
      entitled: x.entitled,
      taken: x.taken,
      adjusted: x.adjusted,
      balance: x.balance,
      pending: x.pending,
      /** What can still be applied for; null for a type with no limit. */
      available: x.annual_days === null ? null : x.balance - x.pending,
    }));
  }

  balances(a: Actor, userId: string, year: number) {
    return this.tenant(a, async (tx) => {
      // 404 for someone who is not staff here (another organization, or a campus the actor cannot see)
      await assertStaff(tx, userId, true);
      return this.balancesIn(tx, a, userId, year);
    });
  }

  /** Everyone's balance, one row per person and type (HR). */
  async allBalances(a: Actor, year: number) {
    return this.tenant(a, async (tx) => {
      const staff = await staffIds(tx);
      await ensureEntitlements(tx, a.institutionId, staff, year);
      const r = await tx.execute<{
        user_id: string;
        name: string;
        type_name: string;
        entitled: number;
        taken: number;
        balance: number;
      }>(sql`
        select u.id as user_id, u.display_name as name, t.name as type_name,
          coalesce(sum(l.days) filter (where l.kind in ('accrual', 'carry_forward')), 0)::float8 as entitled,
          (-coalesce(sum(l.days) filter (where l.kind in ('used', 'returned')), 0))::float8 as taken,
          coalesce(sum(l.days), 0)::float8 as balance
        from unnest(array[${inList(staff)}]::uuid[]) s
        join users u on u.id = s
        cross join leave_types t
        left join leave_ledger l on l.leave_type_id = t.id and l.user_id = s and l.year = ${year}
        where t.archived_at is null and t.annual_days is not null
        group by u.id, u.display_name, t.id, t.name order by u.display_name, t.name`);
      return r.rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        typeName: x.type_name,
        entitled: x.entitled,
        taken: x.taken,
        balance: x.balance,
      }));
    });
  }

  /** HR corrects a balance with a signed row (a new row, never an edit). */
  adjust(
    a: Actor,
    input: { userId: string; leaveTypeId: string; year: number; days: number; note: string },
  ) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, input.userId);
      await lockPerson(tx, input.userId);
      const [t] = (
        await tx.execute<{ annual_days: number | null }>(
          sql`select annual_days::float8 as annual_days from leave_types where id = ${input.leaveTypeId}`,
        )
      ).rows;
      if (!t) throw new AppError('RESOURCE_NOT_FOUND');
      await ensureEntitlements(tx, a.institutionId, [input.userId], input.year);
      const [bal] = (
        await tx.execute<{ b: number }>(sql`
          select coalesce(sum(days), 0)::float8 as b from leave_ledger
          where user_id = ${input.userId} and leave_type_id = ${input.leaveTypeId} and year = ${input.year}`)
      ).rows;
      if (t.annual_days !== null && (bal?.b ?? 0) + input.days < 0)
        throw new AppError('LEAVE_INSUFFICIENT_BALANCE', { balance: bal?.b ?? 0 });
      await tx.execute(sql`
        insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days, note, created_by)
        values (${a.institutionId}, ${input.userId}, ${input.leaveTypeId}, ${input.year}, 'adjustment', ${input.days},
          ${input.note}, ${a.userId})`);
      await this.audit(tx, a, 'leave.adjusted', 'user', input.userId, {
        leaveTypeId: input.leaveTypeId,
        year: input.year,
        days: input.days,
        note: input.note,
      });
    });
  }

  // ── Applications ─────────────────────────────────────────────────────────

  /**
   * `owner`: the applicant is the Owner. Nobody is above them to decide (and no one decides their own
   * leave), so it is recorded as approved at once instead of waiting for ever.
   */
  apply(a: Actor, input: ApplyInput, owner = false) {
    return this.tenant(a, async (tx) => {
      await assertStaff(tx, a.userId);
      await lockPerson(tx, a.userId);
      // A repeat of the same form (double click, retry) returns the first application.
      const [dup] = (
        await tx.execute<{ id: string; user_id: string; status: string }>(
          sql`select id, user_id, status from leave_applications where idempotency_key = ${input.idempotencyKey}`,
        )
      ).rows;
      if (dup) {
        if (dup.user_id !== a.userId) throw new AppError('RESOURCE_CONFLICT');
        return { id: dup.id, status: dup.status, repeated: true };
      }

      const [type] = (
        await tx.execute<TypeRow>(
          sql`select ${TYPE_COLS} from leave_types where id = ${input.leaveTypeId} and archived_at is null`,
        )
      ).rows;
      if (!type) throw invalid('leaveTypeId', 'choose one of the leave types');
      if (input.to < input.from) throw invalid('to', 'the last day is before the first day');
      if (input.from.slice(0, 4) !== input.to.slice(0, 4))
        throw invalid('to', 'apply separately for each calendar year');
      if (input.halfDay && (input.from !== input.to || !type.half_day_allowed))
        throw invalid(
          'halfDay',
          type.half_day_allowed ? 'a half day is a single day' : 'this leave type has no half days',
        );
      const today = await todayFor(tx);
      const earliest = new Date(Date.parse(`${today}T00:00:00Z`) - BACKDATE_DAYS * 86_400_000)
        .toISOString()
        .slice(0, 10);
      if (input.from < earliest)
        throw invalid(
          'from',
          `leave can be applied for up to ${BACKDATE_DAYS} days after the fact`,
        );

      const dates = await workingDays(tx, input.from, input.to);
      if (!dates.length) throw new AppError('LEAVE_NO_WORKING_DAYS');
      const fraction = input.halfDay ? 0.5 : 1;
      const days = dates.length * fraction;
      if (type.document_after_days !== null && days > type.document_after_days) {
        if (!input.documentFileId) throw new AppError('LEAVE_DOCUMENT_REQUIRED');
      }
      if (input.documentFileId) {
        const f = await tx.execute(
          sql`select 1 from files where id = ${input.documentFileId} and uploaded_by = ${a.userId}`,
        );
        if (!f.rows.length) throw invalid('documentFileId', 'upload the document first');
      }

      const year = Number(input.from.slice(0, 4));
      const overlap = await tx.execute<{ on_date: string }>(sql`
        select on_date::text from leave_days where user_id = ${a.userId}
          and on_date = any(array[${inList(dates)}]::date[]) order by on_date limit 1`);
      if (overlap.rows[0]) throw new AppError('LEAVE_OVERLAP', { date: overlap.rows[0].on_date });

      if (type.annual_days !== null) {
        const [b] = (await this.balancesIn(tx, a, a.userId, year)).filter(
          (x) => x.leaveTypeId === type.id,
        );
        if (!b || (b.available ?? 0) < days)
          throw new AppError('LEAVE_INSUFFICIENT_BALANCE', {
            available: b?.available ?? 0,
            requested: days,
          });
      }

      const campusId = await campusOf(tx, a, a.userId);
      let id: string;
      try {
        const [row] = (
          await tx.execute<{ id: string }>(sql`
            insert into leave_applications (institution_id, campus_id, user_id, leave_type_id, from_date, to_date, half_day,
              days, reason, document_file_id, idempotency_key)
            values (${a.institutionId}, ${campusId}, ${a.userId}, ${type.id}, ${input.from}::date, ${input.to}::date,
              ${input.halfDay}, ${days}, ${input.reason ?? null}, ${input.documentFileId ?? null}, ${input.idempotencyKey})
            returning id`)
        ).rows;
        id = (row as { id: string }).id;
        for (const d of dates)
          await tx.execute(sql`
            insert into leave_days (institution_id, campus_id, application_id, user_id, on_date, fraction)
            values (${a.institutionId}, ${campusId}, ${id}, ${a.userId}, ${d}::date, ${fraction})`);
      } catch (e) {
        if (pgConstraint(e) === 'leave_days_user_date') throw new AppError('LEAVE_OVERLAP');
        throw e;
      }
      const [me] = (
        await tx.execute<{ n: string }>(
          sql`select display_name as n from users where id = ${a.userId}`,
        )
      ).rows;
      const range = input.from === input.to ? input.from : `${input.from} to ${input.to}`;
      const summary = `${me?.n ?? 'A staff member'}: ${type.name}, ${range} (${days} day${days === 1 ? '' : 's'})`;
      await this.audit(tx, a, 'leave.applied', 'leave_application', id, {
        type: type.name,
        from: input.from,
        to: input.to,
        days,
      });
      // Who decides is the approvals engine's business (a saved rule, else one leave:approve holder); with approval switched off
      // for leave the application is approved on the spot.
      if (!owner && (await isApprovalRequired(tx, 'leave'))) {
        await requestApproval(tx, a, { kind: 'leave', subjectId: id, summary, campusId });
        return { id, status: 'pending', repeated: false };
      }
      await decideLeaveIn(
        tx,
        a,
        id,
        'approve',
        owner
          ? 'Recorded by the Owner: no approval needed.'
          : 'Approval is not required for leave.',
        true,
      );
      return { id, status: 'approved', repeated: false };
    });
  }

  /** The approvers' queue. Campus RLS limits it to the campus the approver works in. */
  list(a: Actor, f: ApplicationFilter) {
    return this.tenant(a, async (tx) => {
      const where = sql`where true
        ${f.status ? sql`and a.status = ${f.status}` : sql``}
        ${f.userId ? sql`and a.user_id = ${f.userId}` : sql``}
        ${f.from ? sql`and a.to_date >= ${f.from}::date` : sql``}
        ${f.to ? sql`and a.from_date <= ${f.to}::date` : sql``}`;
      const [n] = (
        await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from leave_applications a ${where}`,
        )
      ).rows;
      const rows = (
        await tx.execute<AppRow>(sql`${APP_SELECT} ${where}
          order by (a.status = 'pending') desc, a.from_date desc, a.id
          limit ${f.pageSize} offset ${(f.page - 1) * f.pageSize}`)
      ).rows;
      return { items: rows.map(appView), total: n?.n ?? 0, page: f.page, pageSize: f.pageSize };
    });
  }

  /** A person's own applications, newest first. */
  mine(a: Actor) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<AppRow>(
          sql`${APP_SELECT} where a.user_id = ${a.userId} order by a.from_date desc, a.id limit 200`,
        )
      ).rows.map(appView),
    );
  }

  /**
   * The approver's decision, through the approvals engine (who may decide, step by step, delegation and
   * escalation are the engine's rules); this adds the leave-specific refusals first.
   */
  decide(a: ApprovalActor, id: string, decision: 'approve' | 'reject', note?: string) {
    return this.tenant(a, async (tx) => {
      const app = await lockApp(tx, id);
      if (app.user_id === a.userId) throw new AppError('LEAVE_OWN_REQUEST');
      if (app.status !== 'pending') throw new AppError('LEAVE_NOT_PENDING');
      if (decision === 'reject' && !note?.trim())
        throw invalid('note', 'say why the leave is rejected');
      const req = await this.requestOf(tx, id);
      if (!req) throw new AppError('LEAVE_NOT_PENDING');
      await decideApproval(tx, a, req, { action: decision, note });
      return { id, status: decision === 'approve' ? 'approved' : 'rejected' };
    });
  }

  private async requestOf(tx: Tx, applicationId: string) {
    return (
      await tx.execute<{ id: string }>(
        sql`select id from approval_requests where kind = 'leave' and subject_id = ${applicationId} and status = 'pending'`,
      )
    ).rows[0]?.id;
  }

  /**
   * Cancels pending or approved leave. The applicant may cancel pending leave, and approved leave
   * that has not started; an approver may cancel any. Pending leave is withdrawn through the approvals
   * engine (its request is cancelled, its hook frees the days); an approved cancellation gives the days
   * back (a `returned` ledger row) and takes the "leave" marks out of staff attendance.
   */
  cancel(a: ApprovalActor, id: string, approver: boolean) {
    return this.tenant(a, async (tx) => {
      const app = await lockApp(tx, id);
      if (app.user_id !== a.userId && !approver) throw new AppError('RESOURCE_NOT_FOUND');
      await lockPerson(tx, app.user_id);
      if (app.status !== 'pending' && app.status !== 'approved')
        throw new AppError('LEAVE_NOT_PENDING');
      if (app.status === 'approved' && !approver && app.from_date <= (await todayFor(tx)))
        throw new AppError('LEAVE_CANNOT_CANCEL');
      if (app.status === 'pending') {
        const req = await this.requestOf(tx, id);
        // The route already required leave:approve for an approver, so the engine may treat them as a manager here.
        const who = approver
          ? { ...a, permissions: new Set([...a.permissions, 'approvals:manage']) }
          : a;
        if (req) await cancelApproval(tx, who, req, 'Cancelled');
        else await cancelPendingIn(tx, a, id);
        return { id, status: 'cancelled' };
      }
      await tx.execute(sql`delete from leave_days where application_id = ${id}`);
      if (app.annual_days !== null)
        await tx.execute(sql`
          insert into leave_ledger (institution_id, user_id, leave_type_id, year, kind, days, application_id, note, created_by)
          values (${a.institutionId}, ${app.user_id}, ${app.leave_type_id}, ${Number(app.from_date.slice(0, 4))},
            'returned', ${app.days}, ${id}, 'Leave cancelled', ${a.userId})`);
      await tx.execute(sql`
        delete from staff_attendance
        where evidence ->> 'leave_application_id' = ${id} and check_in is null`);
      await tx.execute(
        sql`update leave_applications set status = 'cancelled', cancelled_at = now() where id = ${id}`,
      );
      if (app.user_id !== a.userId)
        await notifyUsers(tx, a.institutionId, [app.user_id], {
          kind: 'leave',
          title: 'Leave cancelled',
          body: `Your ${app.type_name} (${app.from_date}) was cancelled by an approver.`,
          link: '/leave',
          campusId: app.campus_id,
        });
      await this.audit(tx, a, 'leave.cancelled', 'leave_application', id, {
        userId: app.user_id,
        wasApproved: true,
        days: app.days,
      });
      return { id, status: 'cancelled' };
    });
  }

  // ── Calendar and absence report ──────────────────────────────────────────

  /** Who is away on which day (pending shown as such), for approvers. Campus RLS applies. */
  calendar(a: Actor, from: string, to: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          user_id: string;
          name: string;
          on_date: string;
          fraction: number;
          status: string;
          type_name: string;
          paid: boolean;
        }>(sql`
          select d.user_id, u.display_name as name, d.on_date::text, d.fraction::float8 as fraction, a.status, t.name as type_name, t.paid
          from leave_days d
          join leave_applications a on a.id = d.application_id
          join leave_types t on t.id = a.leave_type_id
          join users u on u.id = d.user_id
          where d.on_date between ${from}::date and ${to}::date
          order by d.on_date, u.display_name`)
      ).rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        date: x.on_date,
        fraction: x.fraction,
        status: x.status,
        typeName: x.type_name,
        paid: x.paid,
      })),
    );
  }

  /** Per person: approved leave (paid / unpaid) and days marked absent, in a date range. */
  absenceReport(a: Actor, from: string, to: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          user_id: string;
          name: string;
          paid: number;
          unpaid: number;
          absent: number;
        }>(sql`
          with leave as (
            select d.user_id,
              coalesce(sum(d.fraction) filter (where t.paid), 0)::float8 as paid,
              coalesce(sum(d.fraction) filter (where not t.paid), 0)::float8 as unpaid
            from leave_days d
            join leave_applications a on a.id = d.application_id and a.status = 'approved'
            join leave_types t on t.id = a.leave_type_id
            where d.on_date between ${from}::date and ${to}::date group by d.user_id),
          absent as (
            select user_id, count(*)::int as n from staff_attendance
            where status = 'absent' and on_date between ${from}::date and ${to}::date group by user_id)
          select u.id as user_id, u.display_name as name, coalesce(l.paid, 0)::float8 as paid,
            coalesce(l.unpaid, 0)::float8 as unpaid, coalesce(ab.n, 0)::int as absent
          from users u
          left join leave l on l.user_id = u.id
          left join absent ab on ab.user_id = u.id
          where l.user_id is not null or ab.user_id is not null
          order by u.display_name`)
      ).rows.map((x) => ({
        userId: x.user_id,
        name: x.name,
        paidDays: x.paid,
        unpaidDays: x.unpaid,
        absentDays: x.absent,
      })),
    );
  }
}
