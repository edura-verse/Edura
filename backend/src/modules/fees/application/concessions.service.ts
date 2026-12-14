import { Inject, Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import type { Actor } from '../../../platform/authz/actor.js';
import { ALL_CAMPUSES, Db, type Tx } from '../../../platform/db/db.js';
import { TenantService } from '../../../platform/db/tenant-service.js';
import { AppError } from '../../../platform/errors/app-error.js';
import { todayFor } from '../../academics/application/academics.service.js';
import {
  type Concession,
  type ConcessionKind,
  reductionsFor,
  type SiblingRule,
  siblingBps,
} from '../domain/concessions.js';
import { pct } from '../domain/money.js';
import { APPROVALS, type ApprovalsPort } from './approvals-port.js';
import { inList } from './payments.js';

const LABEL: Record<ConcessionKind, string> = {
  scholarship: 'Scholarship',
  discount: 'Discount',
  concession: 'Concession',
  sibling_discount: 'Sibling discount',
};
const ord = (n: number) => (n === 2 ? '2nd' : `${n}rd or later`);

/**
 * Takes the standing concessions and the sibling rule off freshly made vouchers, as negative
 * fee_adjustments rows, so the append-only trail stays the one place a voucher's price changes.
 * Call it once, right after the vouchers are inserted (it is not idempotent by itself: the voucher
 * generator only creates a voucher once).
 */
export async function applyStandingConcessions(db: Db, tx: Tx, a: Actor, voucherIds: string[]) {
  if (!voucherIds.length) return;
  const vs = (
    await tx.execute<{
      id: string;
      campus_id: string;
      student_user_id: string;
      amount_minor: number;
      fee_head_id: string | null;
      due_on: string;
    }>(
      sql`select id, campus_id, student_user_id, amount_minor, fee_head_id, due_on::text as due_on from fee_vouchers where id in (${inList(voucherIds)})`,
    )
  ).rows;
  const studentIds = [...new Set(vs.map((v) => v.student_user_id))];
  const rows = (
    await tx.execute<{
      id: string;
      student_user_id: string;
      kind: ConcessionKind;
      bps: number | null;
      fixed_minor: number | null;
      fee_head_id: string | null;
      from_date: string;
      to_date: string | null;
      reason: string;
      authorized_by: string;
    }>(sql`
      select id, student_user_id, kind, bps, fixed_minor, fee_head_id, from_date::text as from_date,
        to_date::text as to_date, reason, coalesce(approved_by, requested_by) as authorized_by
      from student_concessions where status = 'active' and student_user_id in (${inList(studentIds)})
      order by created_at, id`)
  ).rows;
  const [set] = (
    await tx.execute<{ on: boolean; second: number; third: number; head: string | null }>(
      sql`select sibling_enabled as on, sibling_second_bps as second, sibling_third_bps as third, sibling_head_id as head from fee_settings`,
    )
  ).rows;
  const rule: SiblingRule = {
    enabled: set?.on ?? false,
    secondBps: set?.second ?? 0,
    thirdBps: set?.third ?? 0,
    headId: set?.head ?? null,
  };
  if (!rows.length && !rule.enabled) return;
  // A family can span campuses, so the siblings are read across the whole institute.
  const families = new Map<string, { userId: string; createdAt: string }[]>();
  if (rule.enabled)
    for (const r of (
      await db.withTenant(
        { tenantId: a.institutionId, actorUserId: a.userId, campus: ALL_CAMPUSES },
        (t) =>
          t.execute<{ of: string; user_id: string; created_at: string }>(sql`
            select distinct g1.student_user_id as of, s.user_id,
              to_char(s.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') as created_at
            from guardian_links g1
            join guardian_links g2 on g2.institution_id = g1.institution_id and g2.guardian_user_id = g1.guardian_user_id
            join students s on s.institution_id = g2.institution_id and s.user_id = g2.student_user_id and s.archived_at is null
            join memberships m on m.institution_id = s.institution_id and m.user_id = s.user_id and m.status = 'active'
            where g1.student_user_id in (${inList(studentIds)})`),
      )
    ).rows)
      families.set(r.of, [
        ...(families.get(r.of) ?? []),
        { userId: r.user_id, createdAt: r.created_at },
      ]);
  const out: {
    voucher_id: string;
    campus_id: string;
    kind: string;
    amount_minor: number;
    reason: string;
    authorized_by: string;
  }[] = [];
  for (const v of vs) {
    const cs: Concession[] = rows
      .filter((c) => c.student_user_id === v.student_user_id)
      .map((c) => ({
        id: c.id,
        kind: c.kind,
        bps: c.bps,
        fixedMinor: c.fixed_minor,
        feeHeadId: c.fee_head_id,
        fromDate: c.from_date,
        toDate: c.to_date,
        reason: c.reason,
      }));
    const taken = reductionsFor(v.amount_minor, v.fee_head_id, v.due_on, cs);
    for (const r of taken)
      out.push({
        voucher_id: v.id,
        campus_id: v.campus_id,
        kind: r.kind,
        amount_minor: r.amountMinor,
        reason: `${LABEL[r.kind]}: ${r.reason}`,
        authorized_by: rows.find((c) => c.id === r.concessionId)?.authorized_by as string,
      });
    const left = v.amount_minor + taken.reduce((n, r) => n + r.amountMinor, 0);
    const family = families.get(v.student_user_id) ?? [];
    const bps =
      rule.headId === null || rule.headId === v.fee_head_id
        ? siblingBps(rule, family, v.student_user_id)
        : 0;
    const take = Math.min(pct(v.amount_minor, bps), left);
    if (bps > 0 && take > 0) {
      const rank = bps === rule.secondBps && family.length >= 2 ? 2 : 3;
      out.push({
        voucher_id: v.id,
        campus_id: v.campus_id,
        kind: 'sibling_discount',
        amount_minor: -take,
        reason: `Sibling discount: ${ord(rank)} child, ${(bps / 100).toFixed(2).replace(/\.00$/, '')}%`,
        authorized_by: a.userId,
      });
    }
  }
  if (out.length)
    await tx.execute(sql`
      insert into fee_adjustments (institution_id, campus_id, voucher_id, kind, amount_minor, reason, authorized_by)
      select ${a.institutionId}, x.campus_id, x.voucher_id, x.kind, x.amount_minor, x.reason, x.authorized_by
      from jsonb_to_recordset(${JSON.stringify(out)}::jsonb)
        as x(voucher_id uuid, campus_id uuid, kind text, amount_minor int, reason text, authorized_by uuid)`);
}

/** Approval handler for fee_concession: the concession starts applying to vouchers made from now on. */
export async function approveConcession(tx: Tx, who: { userId: string }, id: string) {
  const r = await tx.execute(sql`
    update student_concessions set status = 'active', approved_by = ${who.userId}, decided_at = now()
    where id = ${id} and status = 'pending'`);
  if (!r.rowCount) throw new AppError('FEE_REQUEST_NOT_PENDING');
}

export async function rejectConcession(tx: Tx, who: { userId: string }, id: string) {
  const r = await tx.execute(sql`
    update student_concessions set status = 'rejected', approved_by = ${who.userId}, decided_at = now()
    where id = ${id} and status = 'pending'`);
  if (!r.rowCount) throw new AppError('FEE_REQUEST_NOT_PENDING');
}

export interface ConcessionInput {
  studentUserId: string;
  feeHeadId?: string;
  kind: 'scholarship' | 'discount' | 'concession';
  bps?: number;
  fixedMinor?: number;
  fromDate: string;
  toDate?: string;
  reason: string;
}

@Injectable()
export class ConcessionsService extends TenantService {
  constructor(
    @Inject(Db) db: Db,
    @Inject(APPROVALS) private readonly approvals: ApprovalsPort,
  ) {
    super(db);
  }

  list(a: Actor, studentUserId?: string) {
    return this.tenant(a, async (tx) =>
      (
        await tx.execute<{
          id: string;
          student_user_id: string;
          student: string;
          head: string | null;
          fee_head_id: string | null;
          kind: string;
          bps: number | null;
          fixed_minor: number | null;
          from_date: string;
          to_date: string | null;
          reason: string;
          status: string;
          requested_by: string;
        }>(sql`
          select c.id, c.student_user_id, su.display_name as student, h.name as head, c.fee_head_id, c.kind, c.bps, c.fixed_minor,
            c.from_date::text as from_date, c.to_date::text as to_date, c.reason, c.status, ru.display_name as requested_by
          from student_concessions c join users su on su.id = c.student_user_id join users ru on ru.id = c.requested_by
          left join fee_heads h on h.id = c.fee_head_id
          ${studentUserId ? sql`where c.student_user_id = ${studentUserId}` : sql``}
          order by c.created_at desc limit 1000`)
      ).rows.map((x) => ({
        id: x.id,
        studentUserId: x.student_user_id,
        studentName: x.student,
        feeHeadId: x.fee_head_id,
        headName: x.head,
        kind: x.kind,
        bps: x.bps,
        fixedMinor: x.fixed_minor,
        fromDate: x.from_date,
        toDate: x.to_date,
        reason: x.reason,
        status: x.status,
        requestedBy: x.requested_by,
      })),
    );
  }

  /** Adds a standing concession. It waits for its fee_concession approval before it applies to any voucher. */
  create(a: Actor, input: ConcessionInput) {
    return this.tenant(a, async (tx) => {
      const [st] = (
        await tx.execute<{ campus_id: string; name: string }>(
          sql`select s.campus_id, u.display_name as name from students s join users u on u.id = s.user_id where s.user_id = ${input.studentUserId}`,
        )
      ).rows;
      if (!st) throw new AppError('RESOURCE_NOT_FOUND');
      if (input.feeHeadId) {
        const h = await tx.execute(
          sql`select 1 from fee_heads where id = ${input.feeHeadId} and active`,
        );
        if (!h.rows.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'feeHeadId', message: 'choose an active fee head' },
          ]);
      }
      const [row] = (
        await tx.execute<{ id: string }>(sql`
          insert into student_concessions (institution_id, campus_id, student_user_id, fee_head_id, kind, bps, fixed_minor,
            from_date, to_date, reason, requested_by)
          values (${a.institutionId}, ${st.campus_id}, ${input.studentUserId}, ${input.feeHeadId ?? null}, ${input.kind},
            ${input.bps ?? null}, ${input.fixedMinor ?? null}, ${input.fromDate}::date, ${input.toDate ?? null}::date,
            ${input.reason}, ${a.userId})
          returning id`)
      ).rows;
      const id = row?.id as string;
      const what = input.bps
        ? `${(input.bps / 100).toFixed(2)}%`
        : `PKR ${(input.fixedMinor as number) / 100}`;
      const done = !(await this.approvals.required(tx, 'fee_concession'));
      if (!done)
        await this.approvals.request(tx, a, {
          kind: 'fee_concession',
          subjectId: id,
          summary: `${LABEL[input.kind]} for ${st.name}: ${what}`,
          amountMinor: input.fixedMinor ?? 0,
          campusId: st.campus_id,
        });
      if (done) await approveConcession(tx, a, id);
      await this.audit(tx, a, 'fees.concession_requested', 'student_concession', id, {
        studentUserId: input.studentUserId,
        kind: input.kind,
        bps: input.bps,
        fixedMinor: input.fixedMinor,
        reason: input.reason,
      });
      return { id, status: done ? 'active' : 'pending' };
    });
  }

  /** Stops a concession from applying to vouchers made from now on (those already made keep it). */
  end(a: Actor, id: string) {
    return this.tenant(a, async (tx) => {
      const today = await todayFor(tx);
      const r = await tx.execute(sql`
        update student_concessions set status = 'ended', to_date = least(coalesce(to_date, ${today}::date), ${today}::date)
        where id = ${id} and status in ('pending', 'active')`);
      if (!r.rowCount) throw new AppError('RESOURCE_NOT_FOUND');
      await this.audit(tx, a, 'fees.concession_ended', 'student_concession', id);
    });
  }

  siblingRule(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [s] = (
        await tx.execute<{ on: boolean; second: number; third: number; head: string | null }>(
          sql`select sibling_enabled as on, sibling_second_bps as second, sibling_third_bps as third, sibling_head_id as head from fee_settings`,
        )
      ).rows;
      return {
        enabled: s?.on ?? false,
        secondBps: s?.second ?? 0,
        thirdBps: s?.third ?? 0,
        headId: s?.head ?? null,
      };
    });
  }

  setSiblingRule(a: Actor, r: SiblingRule) {
    return this.tenant(a, async (tx) => {
      if (r.headId) {
        const h = await tx.execute(sql`select 1 from fee_heads where id = ${r.headId} and active`);
        if (!h.rows.length)
          throw new AppError('VALIDATION_FAILED', [
            { path: 'headId', message: 'choose an active fee head' },
          ]);
      }
      await tx.execute(sql`
        insert into fee_settings (institution_id, sibling_enabled, sibling_second_bps, sibling_third_bps, sibling_head_id)
        values (${a.institutionId}, ${r.enabled}, ${r.secondBps}, ${r.thirdBps}, ${r.headId})
        on conflict (institution_id) do update set sibling_enabled = excluded.sibling_enabled,
          sibling_second_bps = excluded.sibling_second_bps, sibling_third_bps = excluded.sibling_third_bps,
          sibling_head_id = excluded.sibling_head_id, updated_at = now()`);
      await this.audit(tx, a, 'fees.sibling_rule_set', undefined, undefined, { ...r });
    });
  }

  /** A single reduction at or above this many paisa waits for a fee_adjustment_high approval. Null: never. */
  adjustmentThreshold(a: Actor) {
    return this.tenant(a, async (tx) => {
      const [r] = (
        await tx.execute<{ t: number | null }>(
          sql`select adjustment_threshold_minor as t from fee_settings`,
        )
      ).rows;
      return { thresholdMinor: r?.t ?? null };
    });
  }

  setAdjustmentThreshold(a: Actor, thresholdMinor: number | null) {
    return this.tenant(a, async (tx) => {
      await tx.execute(sql`
        insert into fee_settings (institution_id, adjustment_threshold_minor) values (${a.institutionId}, ${thresholdMinor})
        on conflict (institution_id) do update set adjustment_threshold_minor = excluded.adjustment_threshold_minor, updated_at = now()`);
      await this.audit(tx, a, 'fees.adjustment_threshold_set', undefined, undefined, {
        thresholdMinor,
      });
    });
  }
}
